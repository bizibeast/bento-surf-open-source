-- Run with psql -v ON_ERROR_STOP=1 in an empty disposable database.
begin;
create table public.social_connections(id int primary key);
create table public.social_posts(id int primary key, user_id int);
-- Create the automation FK first, as in production. Its cascade can run before
-- the target FK has set connection_id to null.
create table public.facebook_dm_automations(
  connection_id int references public.social_connections on delete cascade,
  scheduled_post_id int, user_id int
);
create table public.social_post_targets(
  connection_id int references public.social_connections on delete set null,
  post_id int, provider text, provider_settings jsonb, remote_post_url text
);
\ir ../migrations/20261220130000_scheduled_auto_dm_disconnect.sql
create trigger facebook_dm_clear_scheduled_config before delete on public.facebook_dm_automations
  for each row execute function public.clear_deleted_scheduled_post_auto_dm();

insert into public.social_connections values (1),(2);
insert into public.social_posts values (10,3),(20,3);
insert into public.facebook_dm_automations values (1,10,3),(2,20,3);
insert into public.social_post_targets values
  (1,10,'facebook','{"scheduledAutoDm":true,"other":true}','first'),
  (2,20,'facebook','{"scheduledAutoDm":true,"other":true}','second');

delete from public.facebook_dm_automations where connection_id=1;
delete from public.social_connections where id=2;
do $$ begin
  if not exists (select 1 from public.social_post_targets where connection_id=1
      and remote_post_url='first' and provider_settings='{"other":true}') then
    raise exception 'Deleting a rule must preserve its connected target';
  end if;
  if not exists (select 1 from public.social_post_targets where connection_id is null
      and remote_post_url='second' and provider_settings='{"other":true}') then
    raise exception 'Disconnect must preserve post history and remove scheduled Auto-DM';
  end if;
end $$;
rollback;
