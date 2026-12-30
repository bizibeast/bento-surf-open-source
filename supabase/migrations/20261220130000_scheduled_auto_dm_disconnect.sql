create or replace function public.clear_deleted_scheduled_post_auto_dm()
returns trigger language plpgsql security invoker set search_path = public, pg_temp as $$
begin
  if old.scheduled_post_id is not null then
    update public.social_post_targets t
    set provider_settings = t.provider_settings - 'scheduledAutoDm',
        -- During a cascading delete, the parent is gone but ON DELETE SET NULL
        -- may still be queued. Detach in this same update to satisfy the FK.
        connection_id = (select c.id from public.social_connections c where c.id = old.connection_id)
    where t.post_id = old.scheduled_post_id and t.connection_id = old.connection_id
      and t.provider = case when tg_table_name = 'twitter_dm_automations' then 'twitter' else 'facebook' end
      and exists (select 1 from public.social_posts p where p.id = t.post_id and p.user_id = old.user_id);
  end if;
  return old;
end;
$$;
