-- Per-account product limits, durable budget deferrals, and branded delivery links.
alter table public.social_connections add column auto_dm_hourly_limit integer not null default 20
  check (auto_dm_hourly_limit between 2 and 250);

alter table public.instagram_dm_events drop constraint instagram_dm_events_status_check;
alter table public.instagram_dm_events add constraint instagram_dm_events_status_check
  check (status in ('received', 'processing', 'queued', 'sent', 'ignored', 'failed'));

create table public.instagram_dm_deferred (
  event_id uuid primary key references public.instagram_dm_events(id) on delete cascade,
  connection_id uuid not null references public.social_connections(id) on delete cascade,
  automation_id uuid not null references public.instagram_dm_automations(id) on delete cascade,
  run_id uuid references public.instagram_dm_runs(id) on delete cascade,
  encrypted_event text not null check (length(encrypted_event) <= 100000),
  due_at timestamptz not null,
  expires_at timestamptz not null,
  leased_until timestamptz,
  created_at timestamptz not null default now()
);
create index instagram_dm_deferred_due_idx on public.instagram_dm_deferred(due_at);
create index instagram_dm_deferred_connection_idx on public.instagram_dm_deferred(connection_id, created_at);
alter table public.instagram_dm_deferred enable row level security;
revoke all on public.instagram_dm_deferred from public, anon, authenticated;
grant all on public.instagram_dm_deferred to service_role;

create or replace function public.claim_meta_dm_send(
  p_provider text, p_provider_user_id text, p_sender_id_hash text,
  p_event_id uuid, p_automation_id uuid, p_event_type text, p_outbound_count integer default 1
) returns text language plpgsql security definer set search_path = '' as $$
declare
  v_now timestamptz := clock_timestamp();
  v_paused_until timestamptz;
  v_minute_count integer;
  v_day_count integer;
  v_hour_count integer;
  v_hour_limit integer;
begin
  if p_provider not in ('instagram', 'facebook') or p_event_type not in ('comment', 'message')
    or p_provider_user_id is null or p_event_id is null or p_automation_id is null
    or length(coalesce(p_sender_id_hash, '')) < 16 or p_outbound_count not between 1 and 2 then
    return 'recipient_missing';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(p_provider || ':' || p_provider_user_id, 0));
  if exists (select 1 from public.meta_dm_recipient_preferences r where r.provider = p_provider
    and r.provider_user_id = p_provider_user_id and r.sender_id_hash = p_sender_id_hash
    and r.opted_out_at is not null) then
    return 'recipient_opted_out';
  end if;
  select paused_until into v_paused_until from public.meta_dm_account_guard g
    where g.provider = p_provider and g.provider_user_id = p_provider_user_id;
  if v_paused_until > v_now then return 'account_paused'; end if;
  -- Instagram retries refresh their own reservation immediately before delivery so
  -- a delayed retry cannot use an expired hourly slot. Facebook retains its existing behavior.
  if p_provider <> 'instagram' and exists (select 1 from public.meta_dm_send_claims c where c.provider = p_provider
    and c.provider_user_id = p_provider_user_id and c.event_id = p_event_id) then
    return 'allowed';
  end if;
  -- A repeated comment on the same campaign does not trigger another private reply.
  if p_event_type = 'comment' and exists (
    select 1 from public.meta_dm_send_claims c where c.provider = p_provider
      and c.provider_user_id = p_provider_user_id and c.sender_id_hash = p_sender_id_hash
      and c.automation_id = p_automation_id and c.event_type = 'comment'
      and c.claimed_at > v_now - interval '24 hours'
      and (p_provider <> 'instagram' or c.event_id <> p_event_id)
  ) then return 'recipient_cooldown'; end if;
  select coalesce(sum(c.outbound_count), 0)::integer into v_minute_count
    from public.meta_dm_send_claims c where c.provider = p_provider
      and c.provider_user_id = p_provider_user_id and c.claimed_at > v_now - interval '1 minute'
      and (p_provider <> 'instagram' or c.event_id <> p_event_id);
  select coalesce(sum(c.outbound_count), 0)::integer into v_day_count
    from public.meta_dm_send_claims c where c.provider = p_provider
      and c.provider_user_id = p_provider_user_id and c.claimed_at > v_now - interval '24 hours'
      and (p_provider <> 'instagram' or c.event_id <> p_event_id);
  if p_provider = 'instagram' then
    select coalesce(min(c.auto_dm_hourly_limit), 20) into v_hour_limit
      from public.social_connections c where c.provider = p_provider
        and c.provider_user_id = p_provider_user_id;
    select coalesce(sum(c.outbound_count), 0)::integer into v_hour_count
      from public.meta_dm_send_claims c where c.provider = p_provider
        and c.provider_user_id = p_provider_user_id and c.claimed_at > v_now - interval '1 hour' and c.event_id <> p_event_id;
    if v_hour_count + p_outbound_count > v_hour_limit then return 'account_hourly_budget'; end if;
  end if;
  -- Reserve some account capacity for direct DMs and follow-ups during comment spikes.
  if v_minute_count + p_outbound_count > 20 or v_day_count + p_outbound_count > 250
    or (p_event_type = 'comment' and (v_minute_count + p_outbound_count > 15
      or v_day_count + p_outbound_count > 200))
  then return 'account_budget'; end if;
  insert into public.meta_dm_send_claims
    (provider, provider_user_id, event_id, sender_id_hash, automation_id, event_type, outbound_count, claimed_at)
  values (p_provider, p_provider_user_id, p_event_id, p_sender_id_hash, p_automation_id, p_event_type, p_outbound_count, v_now)
    on conflict (provider, provider_user_id, event_id) do update
      set claimed_at = excluded.claimed_at, outbound_count = excluded.outbound_count;
  delete from public.meta_dm_send_claims c where c.provider = p_provider
    and c.provider_user_id = p_provider_user_id and c.claimed_at < v_now - interval '8 days';
  return 'allowed';
end;
$$;


drop function public.claim_instagram_dm_event(text, text, text, text, text, text, text, text, timestamptz);

create or replace function public.claim_instagram_dm_event(
  p_external_event_id text,
  p_instagram_account_id text,
  p_event_type text,
  p_event_context text,
  p_source_id text,
  p_media_id text default null,
  p_sender_username text default null,
  p_sender_id_hash text default null,
  p_occurred_at timestamptz default null
)
returns table(event_id uuid, should_process boolean, automation_id uuid)
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed_id uuid;
begin
  insert into public.instagram_dm_events (
    external_event_id, instagram_account_id, event_type, event_context,
    source_id, media_id, sender_username, sender_id_hash, occurred_at
  ) values (
    p_external_event_id, p_instagram_account_id, p_event_type, p_event_context,
    p_source_id, p_media_id, p_sender_username, p_sender_id_hash, p_occurred_at
  )
  on conflict (external_event_id) do nothing;

  update public.instagram_dm_events event
  set status = 'processing',
      attempt_count = event.attempt_count + 1,
      error_code = null,
      error_message = null,
      processed_at = null,
      updated_at = now()
  where event.external_event_id = p_external_event_id
    and event.attempt_count < 9
    and not exists (select 1 from public.instagram_dm_deferred d
      where d.event_id = event.id and d.due_at > now())
    and (
      event.status in ('received', 'failed', 'queued')
      or (
        event.status = 'processing'
        and event.updated_at < now() - interval '2 minutes'
      )
    )
  returning event.id into claimed_id;

  if claimed_id is null then
    select event.id into claimed_id
    from public.instagram_dm_events event
    where event.external_event_id = p_external_event_id;
    return query select claimed_id, false, null::uuid;
    return;
  end if;

  return query select claimed_id, true, e.automation_id from public.instagram_dm_events e where e.id = claimed_id;
end;
$$;

revoke all on function public.claim_instagram_dm_event(
  text, text, text, text, text, text, text, text, timestamptz
) from public, anon, authenticated;
grant execute on function public.claim_instagram_dm_event(
  text, text, text, text, text, text, text, text, timestamptz
) to service_role;

comment on function public.claim_instagram_dm_event(
  text, text, text, text, text, text, text, text, timestamptz
) is 'Atomically claims one Instagram event and always returns exactly one decision row.';


-- Save the payload and release workflow leases in the same transaction. Budget waits
-- do not spend provider-error retries, and cannot extend the original message window.
create function public.defer_instagram_dm_event(
  p_event_id uuid, p_connection_id uuid, p_automation_id uuid, p_run_id uuid,
  p_encrypted_event text, p_expires_at timestamptz, p_reason text
) returns void language plpgsql security definer set search_path = '' as $$
declare
  v_account text;
  v_event public.instagram_dm_events%rowtype;
  v_due timestamptz := now() + interval '1 minute';
  v_wait timestamptz;
  v_minute_limit integer;
  v_day_limit integer;
  v_hour_limit integer;
  v_count integer;
  v_outbound integer;
begin
  if p_reason not in ('account_budget', 'account_hourly_budget', 'account_paused')
    or p_expires_at is null or p_expires_at > now() + interval '7 days'
    or p_encrypted_event not like 'v1.%' then raise exception 'Invalid deferral'; end if;
  select * into strict v_event from public.instagram_dm_events where id = p_event_id for update;
  select c.provider_user_id, c.auto_dm_hourly_limit into strict v_account, v_hour_limit
    from public.social_connections c join public.instagram_dm_automations a
      on a.connection_id = c.id and a.user_id = c.user_id
    where c.id = p_connection_id and c.provider = 'instagram' and a.id = p_automation_id;
  if v_account <> v_event.instagram_account_id or v_event.status <> 'processing' then
    raise exception 'Event does not belong to this delivery';
  end if;
  v_minute_limit := case when v_event.event_type = 'comment' then 15 else 20 end;
  v_day_limit := case when v_event.event_type = 'comment' then 200 else 250 end;
  select case when v_event.event_type = 'comment' and a.public_reply_enabled then 2 else 1 end
    into v_outbound from public.instagram_dm_automations a where a.id = p_automation_id;
  select sum(outbound_count), min(claimed_at) + interval '1 minute' into v_count, v_wait
    from public.meta_dm_send_claims where provider = 'instagram' and provider_user_id = v_account
      and claimed_at > now() - interval '1 minute';
  if coalesce(v_count, 0) + v_outbound > v_minute_limit then v_due := greatest(v_due, v_wait); end if;
  select sum(outbound_count), min(claimed_at) + interval '1 hour' into v_count, v_wait
    from public.meta_dm_send_claims where provider = 'instagram' and provider_user_id = v_account
      and claimed_at > now() - interval '1 hour';
  if coalesce(v_count, 0) + v_outbound > v_hour_limit then v_due := greatest(v_due, v_wait); end if;
  select sum(outbound_count), min(claimed_at) + interval '24 hours' into v_count, v_wait
    from public.meta_dm_send_claims where provider = 'instagram' and provider_user_id = v_account
      and claimed_at > now() - interval '24 hours';
  if coalesce(v_count, 0) + v_outbound > v_day_limit then v_due := greatest(v_due, v_wait); end if;
  select paused_until into v_wait from public.meta_dm_account_guard
    where provider = 'instagram' and provider_user_id = v_account;
  v_due := greatest(v_due, v_wait) + interval '1 second';
  if p_run_id is not null then
    select least(p_expires_at, action_expires_at) into p_expires_at
      from public.instagram_dm_runs where id = p_run_id and connection_id = p_connection_id
        and automation_id = p_automation_id and status = 'delivering';
    if p_expires_at is null then raise exception 'Invalid workflow deferral'; end if;
    update public.instagram_dm_runs set status = 'failed', processing_started_at = null,
      attempt_count = greatest(0, attempt_count - 1), error_code = 'account_budget_wait',
      error_message = 'Queued until account capacity is available.', updated_at = now()
      where id = p_run_id;
  end if;
  insert into public.instagram_dm_deferred
    (event_id, connection_id, automation_id, run_id, encrypted_event, due_at, expires_at)
    values (p_event_id, p_connection_id, p_automation_id, p_run_id, p_encrypted_event, v_due, p_expires_at)
    on conflict (event_id) do update set due_at = excluded.due_at, leased_until = null,
      expires_at = least(instagram_dm_deferred.expires_at, excluded.expires_at);
  update public.instagram_dm_events set status = 'queued', connection_id = p_connection_id,
    automation_id = p_automation_id, attempt_count = greatest(0, attempt_count - 1),
    error_code = 'account_budget_wait', error_message = 'Queued until account capacity is available.',
    processed_at = null, updated_at = now() where id = p_event_id;
end;
$$;

create function public.claim_due_instagram_dm_deferred() returns table(event_id uuid)
language plpgsql security definer set search_path = '' as $$
begin
  -- Bounded retention sweep also cleans completed work after a worker crash.
  with done as (
    select d.event_id, d.run_id from public.instagram_dm_deferred d
      join public.instagram_dm_events e on e.id = d.event_id
      where d.expires_at <= now() or e.status in ('sent', 'ignored') or e.attempt_count >= 9
      order by d.expires_at limit 500 for update of d skip locked
  ), events as (
    update public.instagram_dm_events e set status = 'ignored', error_code = 'delivery_window_expired',
      error_message = 'The queued message expired before it could be delivered.', processed_at = now()
      from done where e.id = done.event_id and e.status = 'queued'
  ), runs as (
    update public.instagram_dm_runs r set status = 'expired', processing_started_at = null,
      updated_at = now() from done where r.id = done.run_id and r.error_code = 'account_budget_wait'
  ) delete from public.instagram_dm_deferred d using done where d.event_id = done.event_id;

  -- Dispatch one oldest pending event per account per tick, with recoverable leases.
  return query
    with oldest as (
      select distinct on (d.connection_id) d.event_id from public.instagram_dm_deferred d
        where d.due_at <= now() and d.expires_at > now()
          and (d.leased_until is null or d.leased_until <= now())
        order by d.connection_id, d.created_at, d.event_id
    ), selected as (
      select d.event_id from public.instagram_dm_deferred d join oldest o on o.event_id = d.event_id
        where d.leased_until is null or d.leased_until <= now()
        order by d.due_at limit 100 for update of d skip locked
    ) update public.instagram_dm_deferred d set leased_until = now() + interval '5 minutes'
      from selected s where d.event_id = s.event_id returning d.event_id;
end;
$$;

create function public.finish_instagram_dm_deferred(p_event_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  update public.instagram_dm_runs r set status = 'blocked', processing_started_at = null,
    error_code = e.error_code, error_message = e.error_message, updated_at = now()
    from public.instagram_dm_deferred d join public.instagram_dm_events e on e.id = d.event_id
    where d.event_id = p_event_id and r.id = d.run_id and r.error_code = 'account_budget_wait'
      and (e.status = 'ignored' or e.attempt_count >= 9);
  delete from public.instagram_dm_deferred d using public.instagram_dm_events e
    where d.event_id = p_event_id and e.id = d.event_id
      and (e.status in ('sent', 'ignored') or e.attempt_count >= 9);
end;
$$;

create function public.instagram_dm_delivery_status(p_user_id uuid)
returns table(connection_id uuid, hourly_limit integer, used_this_hour bigint, queued bigint, next_attempt_at timestamptz)
language sql security definer set search_path = '' as $$
  select c.id, c.auto_dm_hourly_limit,
    (select coalesce(sum(s.outbound_count), 0) from public.meta_dm_send_claims s
      where s.provider = 'instagram' and s.provider_user_id = c.provider_user_id
        and s.claimed_at > now() - interval '1 hour'),
    (select count(*) from public.instagram_dm_deferred d where d.connection_id = c.id and d.expires_at > now()),
    (select min(d.due_at) from public.instagram_dm_deferred d where d.connection_id = c.id and d.expires_at > now())
  from public.social_connections c where c.user_id = p_user_id and c.provider = 'instagram';
$$;

create table public.instagram_dm_links (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null unique references public.instagram_dm_events(id) on delete cascade,
  automation_id uuid not null references public.instagram_dm_automations(id) on delete cascade,
  destination_url text not null check (length(destination_url) <= 2048 and destination_url like 'https://%'),
  expires_at timestamptz not null default (now() + interval '90 days'),
  created_at timestamptz not null default now()
);
create index instagram_dm_links_automation_idx on public.instagram_dm_links(automation_id);
create index instagram_dm_links_expiry_idx on public.instagram_dm_links(expires_at);
create table public.instagram_dm_link_clicks (
  id uuid primary key,
  link_id uuid not null references public.instagram_dm_links(id) on delete cascade,
  clicked_at timestamptz not null default now()
);
create index instagram_dm_link_clicks_link_idx on public.instagram_dm_link_clicks(link_id, clicked_at);
create index instagram_dm_link_clicks_expiry_idx on public.instagram_dm_link_clicks(clicked_at);
alter table public.instagram_dm_links enable row level security;
alter table public.instagram_dm_link_clicks enable row level security;
revoke all on public.instagram_dm_links, public.instagram_dm_link_clicks from public, anon, authenticated;
grant all on public.instagram_dm_links, public.instagram_dm_link_clicks to service_role;

create function public.register_instagram_dm_link(p_event_id uuid, p_automation_id uuid, p_destination_url text)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid;
begin
  if not exists (select 1 from public.instagram_dm_events e
    join public.instagram_dm_automations a on a.id = e.automation_id and a.connection_id = e.connection_id
    where e.id = p_event_id and a.id = p_automation_id and e.status = 'processing') then
    raise exception 'Invalid delivery';
  end if;
  insert into public.instagram_dm_links(event_id, automation_id, destination_url)
    values (p_event_id, p_automation_id, p_destination_url)
    on conflict (event_id) do nothing;
  select id into strict v_id from public.instagram_dm_links
    where event_id = p_event_id and automation_id = p_automation_id;
  return v_id;
end;
$$;

create function public.instagram_dm_link_metrics(p_user_id uuid)
returns table(automation_id uuid, clicks bigint) language sql security definer set search_path = '' as $$
  select a.id, count(c.id) from public.instagram_dm_automations a
    left join public.instagram_dm_links l on l.automation_id = a.id
    left join public.instagram_dm_link_clicks c on c.link_id = l.id and c.clicked_at > now() - interval '30 days'
    where a.user_id = p_user_id group by a.id;
$$;

create function public.cleanup_instagram_dm_links() returns void language plpgsql security definer set search_path = '' as $$
begin
  delete from public.instagram_dm_link_clicks where id in
    (select id from public.instagram_dm_link_clicks where clicked_at < now() - interval '30 days' order by clicked_at limit 5000);
  delete from public.instagram_dm_links where id in
    (select id from public.instagram_dm_links where expires_at < now() order by expires_at limit 1000);
end;
$$;

revoke all on function public.defer_instagram_dm_event(uuid, uuid, uuid, uuid, text, timestamptz, text),
  public.claim_due_instagram_dm_deferred(), public.finish_instagram_dm_deferred(uuid),
  public.instagram_dm_delivery_status(uuid), public.register_instagram_dm_link(uuid, uuid, text),
  public.instagram_dm_link_metrics(uuid), public.cleanup_instagram_dm_links() from public, anon, authenticated;
grant execute on function public.defer_instagram_dm_event(uuid, uuid, uuid, uuid, text, timestamptz, text),
  public.claim_due_instagram_dm_deferred(), public.finish_instagram_dm_deferred(uuid),
  public.instagram_dm_delivery_status(uuid), public.register_instagram_dm_link(uuid, uuid, text),
  public.instagram_dm_link_metrics(uuid), public.cleanup_instagram_dm_links() to service_role;

-- Explicit confirmation; unrelated replies do not release the guide.
create or replace function public.claim_instagram_dm_run_for_quick_reply_prompt(
  p_connection_id uuid,
  p_sender_id_hash text,
  p_confirmation_event_id uuid,
  p_reply_text text
)
returns table(
  run_id uuid,
  automation_id uuid,
  user_id uuid,
  should_process boolean
)
language plpgsql
security definer
set search_path = ''
as $$
declare
  claimed_run public.instagram_dm_runs%rowtype;
  normalized_reply text := trim(coalesce(p_reply_text, ''));
begin
  if p_sender_id_hash is null
    or length(p_sender_id_hash) < 16
    or length(normalized_reply) not between 1 and 2000
  then
    return query select null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  update public.instagram_dm_runs run
  set status = 'expired', updated_at = now()
  where run.connection_id = p_connection_id
    and run.sender_id_hash = p_sender_id_hash
    and run.status = 'awaiting_confirmation'
    and run.action_expires_at <= now();

  with candidate as (
    select run.id
    from public.instagram_dm_runs run
    join public.instagram_dm_automations automation
      on automation.id = run.automation_id
     and automation.connection_id = run.connection_id
    where run.connection_id = p_connection_id
      and run.sender_id_hash = p_sender_id_hash
      and run.action_expires_at > now()
      and run.attempt_count < 9
      and automation.enabled = true
      and automation.confirmation_button_label is not null
      and regexp_replace(lower(normalized_reply), '[.!?]+$', '') in
        ('yes', lower(trim(automation.confirmation_button_label)))
      and not exists (select 1 from public.instagram_dm_events e
        where e.id = p_confirmation_event_id and e.automation_id is not null
          and e.automation_id <> run.automation_id)
      and run.quick_reply_prompt_response_id is null
      and (
        run.status = 'awaiting_confirmation'
        or (
          run.confirmation_event_id = p_confirmation_event_id
          and (
            run.status = 'failed'
            or (
              run.status = 'delivering'
              and run.processing_started_at < now() - interval '2 minutes'
            )
          )
        )
      )
    order by (run.confirmation_event_id = p_confirmation_event_id) desc nulls last, run.created_at desc
    limit 1
    for update of run skip locked
  )
  update public.instagram_dm_runs run
  set
    status = 'delivering',
    confirmation_event_id = p_confirmation_event_id,
    attempt_count = run.attempt_count + 1,
    processing_started_at = now(),
    error_code = null,
    error_message = null,
    updated_at = now()
  where run.id = (select candidate.id from candidate)
  returning run.* into claimed_run;

  if claimed_run.id is null then
    return query select null::uuid, null::uuid, null::uuid, false;
    return;
  end if;

  return query
    select claimed_run.id, claimed_run.automation_id, claimed_run.user_id, true;
end;
$$;

revoke all on function public.claim_instagram_dm_run_for_quick_reply_prompt(
  uuid, text, uuid, text
) from public, anon, authenticated;
grant execute on function public.claim_instagram_dm_run_for_quick_reply_prompt(
  uuid, text, uuid, text
) to service_role;

comment on function public.claim_instagram_dm_run_for_quick_reply_prompt(uuid, text, uuid, text) is
  'Claims a sender-bound pending Instagram run so Bento can send a signed native quick reply after the recipient opens Meta''s messaging window.';

create function public.set_instagram_dm_hourly_limit(p_user_id uuid, p_connection_id uuid, p_hourly_limit integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare v_account text; v_previous integer;
begin
  if p_hourly_limit is null or p_hourly_limit not between 2 and 250 then raise exception 'Invalid hourly limit'; end if;
  select provider_user_id, auto_dm_hourly_limit into v_account, v_previous from public.social_connections
    where id = p_connection_id and user_id = p_user_id and provider = 'instagram';
  if v_account is null then raise exception 'Instagram connection not found'; end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('instagram:' || v_account, 0));
  update public.social_connections set auto_dm_hourly_limit = p_hourly_limit
    where id = p_connection_id and user_id = p_user_id;
  if p_hourly_limit > v_previous then
    update public.instagram_dm_deferred set due_at = least(due_at, now()) where connection_id = p_connection_id;
  end if;
  return p_hourly_limit;
end;
$$;
revoke all on function public.set_instagram_dm_hourly_limit(uuid, uuid, integer) from public, anon, authenticated;
grant execute on function public.set_instagram_dm_hourly_limit(uuid, uuid, integer) to service_role;

-- A cascading campaign/connection deletion must not leave a phantom queued event.
create function public.cancel_removed_instagram_dm_deferred() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  update public.instagram_dm_events set status = 'ignored', error_code = 'automation_unavailable',
    error_message = 'This pending delivery was removed.', processed_at = now(), updated_at = now()
    where id = old.event_id and status = 'queued';
  return old;
end;
$$;
revoke all on function public.cancel_removed_instagram_dm_deferred() from public, anon, authenticated;
create trigger cancel_removed_instagram_dm_deferred after delete on public.instagram_dm_deferred
  for each row execute function public.cancel_removed_instagram_dm_deferred();

notify pgrst, 'reload schema';
