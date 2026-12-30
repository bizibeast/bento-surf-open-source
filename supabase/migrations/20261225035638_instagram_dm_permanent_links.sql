-- Sent guide links belong to their creator, not to the automation or transient
-- webhook event. Keep the original IDs for old signed URLs and retry identity.
-- This migration also works with the deployed redirect's expires_at > now filter.
alter table public.instagram_dm_links
  add column user_id uuid references public.profiles(id) on delete cascade;

update public.instagram_dm_links l
set user_id = a.user_id, expires_at = 'infinity'::timestamptz
from public.instagram_dm_automations a
where a.id = l.automation_id;

alter table public.instagram_dm_links
  alter column user_id set not null,
  alter column expires_at set default 'infinity'::timestamptz,
  add constraint instagram_dm_links_no_expiry check (expires_at = 'infinity'::timestamptz),
  drop constraint instagram_dm_links_automation_id_fkey,
  drop constraint instagram_dm_links_event_id_fkey,
  alter column event_id drop not null;

create index instagram_dm_links_user_idx on public.instagram_dm_links(user_id);

comment on column public.instagram_dm_links.automation_id is
  'Immutable delivery-time automation ID. Retained after automation deletion for legacy signed links.';
comment on column public.instagram_dm_links.event_id is
  'Delivery-time event ID for idempotency, independent of event retention. Null only when recovering a historical link whose event is unknown.';
comment on column public.instagram_dm_links.expires_at is
  'Always infinity. Retained for compatibility with previously deployed redirect handlers.';

create or replace function public.register_instagram_dm_link(
  p_event_id uuid, p_automation_id uuid, p_destination_url text
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid;
  v_user_id uuid;
begin
  select a.user_id into v_user_id
    from public.instagram_dm_events e
    join public.instagram_dm_automations a
      on a.id = e.automation_id and a.connection_id = e.connection_id
    where e.id = p_event_id and a.id = p_automation_id and e.status = 'processing'
    for share of e, a;
  if v_user_id is null then raise exception 'Invalid delivery'; end if;

  insert into public.instagram_dm_links(event_id, automation_id, user_id, destination_url)
    values (p_event_id, p_automation_id, v_user_id, p_destination_url)
    on conflict (event_id) do nothing;
  select id into strict v_id from public.instagram_dm_links
    where event_id = p_event_id and automation_id = p_automation_id and user_id = v_user_id;
  return v_id;
end;
$$;

create or replace function public.cleanup_instagram_dm_links()
returns void language plpgsql security definer set search_path = '' as $$
begin
  -- Visit analytics remain bounded; the destination mappings do not expire.
  delete from public.instagram_dm_link_clicks where id in
    (select id from public.instagram_dm_link_clicks
      where clicked_at < now() - interval '30 days' order by clicked_at limit 5000);
end;
$$;

revoke all on function public.register_instagram_dm_link(uuid, uuid, text),
  public.cleanup_instagram_dm_links() from public, anon, authenticated;
grant execute on function public.register_instagram_dm_link(uuid, uuid, text),
  public.cleanup_instagram_dm_links() to service_role;

notify pgrst, 'reload schema';
