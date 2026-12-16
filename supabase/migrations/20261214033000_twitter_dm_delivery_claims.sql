-- A mention may reach several creators. Deduplicate per recipient account, and
-- never replay terminal failures or uncertain outbound sends on webhook retries.
alter table public.twitter_dm_events
  drop constraint twitter_dm_events_external_event_id_key;
alter table public.twitter_dm_events
  add constraint twitter_dm_events_account_external_event_key
  unique (twitter_user_id, external_event_id);

create or replace function public.claim_twitter_dm_event(
  p_external_event_id text,
  p_twitter_user_id text,
  p_event_type text,
  p_source_id text,
  p_sender_username text default null,
  p_sender_id_hash text default null,
  p_occurred_at timestamptz default null
)
returns table(event_id uuid, should_process boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  claimed_id uuid;
begin
  insert into public.twitter_dm_events (
    external_event_id, twitter_user_id, event_type, source_id,
    sender_username, sender_id_hash, occurred_at
  ) values (
    p_external_event_id, p_twitter_user_id, p_event_type, p_source_id,
    p_sender_username, p_sender_id_hash, p_occurred_at
  )
  on conflict (twitter_user_id, external_event_id) do nothing;

  update public.twitter_dm_events event
  set status = 'processing',
      attempt_count = event.attempt_count + 1,
      error_code = null,
      error_message = null,
      updated_at = now()
  where event.twitter_user_id = p_twitter_user_id
    and event.external_event_id = p_external_event_id
    and (event.status = 'received' or (event.status = 'failed' and event.processed_at is null))
    and event.attempt_count < 5
  returning event.id into claimed_id;

  if claimed_id is null then
    select event.id into claimed_id
    from public.twitter_dm_events event
    where event.twitter_user_id = p_twitter_user_id
      and event.external_event_id = p_external_event_id;
    return query select claimed_id, false;
  end if;

  return query select claimed_id, true;
end;
$$;

revoke all on function public.claim_twitter_dm_event(text,text,text,text,text,text,timestamptz)
  from public, anon, authenticated;
grant execute on function public.claim_twitter_dm_event(text,text,text,text,text,text,timestamptz)
  to service_role;
