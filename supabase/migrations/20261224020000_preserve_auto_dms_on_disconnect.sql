begin;

create or replace function private.preserve_social_post_history_on_disconnect()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    -- Separate authorization credentials must not outlive an explicit disconnect.
    delete from public.instagram_audio_connections where connection_id = old.id;
  end if;

  -- A published target keeps its exact provider, account and post URL. A
  -- not-yet-published target must stop trying to use the deleted credential.
  update public.social_post_targets target
  set account_handle_snapshot = old.provider_handle,
      account_display_name_snapshot = old.provider_display_name,
      provider_user_id_snapshot = old.provider_user_id,
      remote_post_url = coalesce(
        nullif(target.remote_post_url, ''),
        (
          select nullif(insight.remote_post_url, '')
          from public.social_content_insights insight
          where insight.connection_id = old.id
            and insight.provider = target.provider
            and insight.remote_post_id = target.remote_post_id
            and nullif(insight.remote_post_url, '') is not null
          order by insight.fetched_at desc
          limit 1
        )
      )
  where target.connection_id = old.id;

  update public.social_post_targets target
  set status = 'failed',
      next_attempt_at = null,
      lease_expires_at = null,
      last_error_code = 'account_disconnected',
      last_error_message = 'The connected account was removed before this destination finished publishing.'
  where target.connection_id = old.id
    and target.status in ('pending', 'queued', 'publishing', 'processing', 'retrying', 'outcome_unknown');

  update public.social_repost_jobs job
  set phase = 'failed',
      next_attempt_at = null,
      lease_expires_at = null,
      last_error_message = 'The connected account was removed before this repost or its removal finished.'
  where job.target_id in (
    select target.id from public.social_post_targets target where target.connection_id = old.id
  )
    and job.phase not in ('removed', 'complete', 'failed');

  update public.social_posts post
  set status = case
    when exists (
      select 1 from public.social_post_targets target
      where target.post_id = post.id and target.status = 'published'
    ) then 'partially_failed'
    else 'failed'
  end
  where post.id in (
    select target.post_id from public.social_post_targets target where target.connection_id = old.id
  )
    and post.status in ('scheduled', 'publishing', 'partially_failed')
    and exists (
      select 1 from public.social_post_targets target
      where target.post_id = post.id and target.status = 'failed'
    )
    and not exists (
      select 1 from public.social_post_targets target
      where target.post_id = post.id
        and target.status in ('pending', 'queued', 'publishing', 'processing', 'retrying', 'outcome_unknown')
    );

  if tg_op = 'UPDATE' then
    return new;
  end if;
  return old;
end;
$$;
revoke all on function private.preserve_social_post_history_on_disconnect()
  from public, anon, authenticated;

-- Disconnect now removes credentials without deleting the account or its Auto DMs.
-- Keep unfinished publishing/repost jobs stopped, as with the old delete path.
create trigger social_connection_stop_posts_on_revoke
  before update of status on public.social_connections
  for each row
  when (old.status is distinct from 'revoked' and new.status = 'revoked')
  execute function private.preserve_social_post_history_on_disconnect();

-- Retained, disconnected identities must not occupy active ownership or profile
-- slots. A new workspace can authorize the account only after its old grant ends.
drop index public.social_connections_instagram_account_unique_idx;
create unique index social_connections_instagram_account_unique_idx
  on public.social_connections(provider, provider_user_id)
  where provider = 'instagram' and status <> 'revoked';

create or replace function public.enforce_social_connection_profile_limit()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  perform pg_advisory_xact_lock(
    hashtextextended(new.user_id::text || ':' || new.provider, 0)
  );

  if exists (
    select 1
    from public.social_connections connection
    where connection.user_id = new.user_id
      and connection.provider = new.provider
      and connection.provider_user_id = new.provider_user_id
  ) then
    return new;
  end if;

  if (
    select count(*)
    from public.social_connections connection
    where connection.user_id = new.user_id
      and connection.provider = new.provider
      and connection.status <> 'revoked'
  ) >= 2 then
    raise exception 'You can connect up to 2 profiles per social platform.'
      using errcode = 'P0001';
  end if;

  return new;
end;
$$;

revoke all on function public.enforce_social_connection_profile_limit() from public;
grant execute on function public.enforce_social_connection_profile_limit() to service_role;


-- Webhook intake must not attach new activity to a retained, disconnected owner.
create or replace function public.link_meta_dm_event_connection() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.connection_id is not null then return new; end if;
  if tg_table_name = 'instagram_dm_events' then
    select c.id into new.connection_id from public.social_connections c
      where c.provider = 'instagram' and c.provider_user_id = new.instagram_account_id
        and c.status = 'active'
      order by c.created_at, c.id limit 1;
  elsif tg_table_name = 'facebook_dm_events' then
    select c.id into new.connection_id from public.social_connections c
      where c.provider = 'facebook' and c.provider_user_id = new.facebook_page_id
        and c.status = 'active'
      order by c.created_at, c.id limit 1;
  end if;
  return new;
end;
$$;

commit;
