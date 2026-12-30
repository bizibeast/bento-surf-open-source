-- Run with psql -v ON_ERROR_STOP=1 in an EMPTY disposable database.
-- Minimal synthetic schema: normal disconnect retains Auto DMs, stops publishing,
-- reconnect keeps their account ID, and explicit hard deletion still cascades.
create schema private;
create role anon;
create role authenticated;
create role service_role;
create table social_connections (
  id integer primary key, user_id integer, provider text, provider_user_id text,
  provider_handle text, provider_display_name text, status text, access_token text,
  unique(user_id, provider, provider_user_id)
);
create unique index social_connections_instagram_account_unique_idx on social_connections(provider, provider_user_id) where provider='instagram';
create table instagram_audio_connections (connection_id integer references social_connections on delete cascade, access_token text);
create table instagram_dm_automations (
  id integer primary key, connection_id integer references social_connections on delete cascade,
  enabled boolean, reply_message text
);
create table facebook_dm_automations (like instagram_dm_automations including all);
alter table facebook_dm_automations add foreign key (connection_id) references social_connections on delete cascade;
create table social_posts (id integer primary key, status text);
create table social_post_targets (
  id integer primary key, post_id integer references social_posts,
  connection_id integer references social_connections on delete set null,
  provider text, status text, remote_post_id text, remote_post_url text,
  account_handle_snapshot text, account_display_name_snapshot text, provider_user_id_snapshot text,
  next_attempt_at timestamptz, lease_expires_at timestamptz, last_error_code text, last_error_message text
);
create table social_content_insights (connection_id integer, provider text, remote_post_id text, remote_post_url text, fetched_at timestamptz);
create table social_repost_jobs (target_id integer, phase text, next_attempt_at timestamptz, lease_expires_at timestamptz, last_error_message text);

\ir ../migrations/20261030074619_social_post_disconnect_snapshot_function.sql
\ir ../migrations/20261030074622_social_post_disconnect_trigger.sql
\ir ../migrations/20261224020000_preserve_auto_dms_on_disconnect.sql

create trigger social_connections_profile_limit before insert on social_connections
  for each row execute function public.enforce_social_connection_profile_limit();

insert into social_connections values
  (1, 10, 'instagram', 'ig-account', 'creator', 'Creator', 'active', 'ig-token'),
  (2, 10, 'facebook', 'fb-page', 'page', 'Page', 'active', 'fb-token');
insert into instagram_audio_connections values (1, 'audio-token');
insert into instagram_dm_automations values (1, 1, true, 'Guide'), (2, 1, false, 'Course'), (3, 1, true, 'Info');
insert into facebook_dm_automations values (1, 2, true, 'Guide'), (2, 2, false, 'Course');
insert into social_posts values (1, 'scheduled'), (2, 'scheduled');
insert into social_post_targets (id,post_id,connection_id,provider,status,remote_post_url) values
  (1,1,1,'instagram','pending',null),
  (2,1,1,'instagram','published','https://instagram.com/p/published'),
  (3,2,2,'facebook','pending',null);
insert into social_repost_jobs (target_id,phase) values (1,'scheduled');

update social_connections set status = 'revoked', access_token = '' where id = 1;
do $$ begin
  if not exists(select 1 from social_connections where id=1 and status='revoked' and access_token='') then raise exception 'Disconnect did not persist'; end if;
  if exists(select 1 from instagram_audio_connections where connection_id=1) then raise exception 'Separate credentials survived disconnect'; end if;
  if (select count(*) from instagram_dm_automations) <> 3 then raise exception 'Saved Instagram Auto DMs were removed'; end if;
  if not exists(select 1 from instagram_dm_automations where id=2 and not enabled and reply_message='Course') then raise exception 'Paused automation changed'; end if;
  if not exists(select 1 from social_post_targets where id=1 and status='failed' and last_error_code='account_disconnected') then raise exception 'Pending publishing did not stop'; end if;
  if not exists(select 1 from social_post_targets where id=2 and status='published' and remote_post_url='https://instagram.com/p/published' and account_handle_snapshot='creator') then raise exception 'Published history changed'; end if;
  if not exists(select 1 from social_repost_jobs where target_id=1 and phase='failed') then raise exception 'Repost did not stop'; end if;
  if not exists(select 1 from social_posts where id=1 and status='partially_failed') then raise exception 'Parent publishing status incorrect'; end if;
  if not exists(select 1 from social_post_targets where id=3 and status='pending') then raise exception 'Another account was affected'; end if;
end $$;

-- OAuth uses the existing owner/provider/account key and must reuse its identity.
insert into social_connections values (3,10,'instagram','ig-account','creator','Creator','active','new-token')
on conflict (user_id,provider,provider_user_id) do update set status=excluded.status,access_token=excluded.access_token;
do $$ begin
  if not exists(select 1 from social_connections where id=1 and status='active' and access_token='new-token') then raise exception 'Reconnect replaced account ID'; end if;
  if (select count(*) from instagram_dm_automations where connection_id=1) <> 3 then raise exception 'Reconnect detached Auto DMs'; end if;
end $$;

update social_connections set status='revoked',access_token='' where id=2;
do $$ begin
  if (select count(*) from facebook_dm_automations) <> 2 then raise exception 'Saved Facebook Auto DMs were removed'; end if;
  if not exists(select 1 from social_posts where id=2 and status='failed') then raise exception 'Disconnected Page kept publishing'; end if;
end $$;

-- A retained revoked identity does not block a freshly authorized workspace.
update social_connections set status='revoked',access_token='' where id=1;
insert into social_connections values (4,20,'instagram','ig-account','creator','Creator','active','other-workspace-token');
do $$ begin
  begin
    insert into social_connections values (5,30,'instagram','ig-account','creator','Creator','active','blocked-token');
    raise exception 'Two workspaces acquired the same active Instagram grant';
  exception when unique_violation then null;
  end;
end $$;
insert into social_connections values
  (6,10,'instagram','old-2','old','Old','revoked',''),
  (7,10,'instagram','old-3','old','Old','revoked',''),
  (8,10,'instagram','new-account','new','New','active','new-account-token');
alter table social_connections add column created_at timestamptz default now();
create table instagram_dm_events (instagram_account_id text, connection_id integer);
create trigger link_instagram_dm_event_connection before insert on instagram_dm_events
  for each row execute function public.link_meta_dm_event_connection();
insert into instagram_dm_events (instagram_account_id) values ('ig-account');
do $$ begin
  if not exists(select 1 from instagram_dm_events where connection_id=4) then raise exception 'Webhook attached to a disconnected owner'; end if;
end $$;

-- Account removal/provider data-deletion can still delete the retained records.
delete from social_connections where id=1;
do $$ begin
  if exists(select 1 from instagram_dm_automations) then raise exception 'Explicit deletion stopped cascading'; end if;
  if not exists(select 1 from social_post_targets where id=2 and connection_id is null and status='published') then raise exception 'Normal hard-delete history preservation regressed'; end if;
end $$;
