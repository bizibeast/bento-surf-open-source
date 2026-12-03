-- Current and pending avatar objects have distinct lifetimes. Only committed,
-- unreferenced keys returned by these service-role RPCs may be removed from R2.
alter table public.commerce_access_grants add column if not exists member_avatar_key text;
alter table public.commerce_community_auth_limits
  add column if not exists avatar_day date not null default (now() at time zone 'UTC')::date,
  add column if not exists avatar_upload_count integer not null default 0 check (avatar_upload_count between 0 and 6);

-- Rows from the preceding deployment may still hold the selected image as pending.
update public.commerce_access_grants set member_avatar_key=member_avatar_upload_key
  where member_avatar_url=member_avatar_upload_url and member_avatar_key is null;
update public.commerce_access_grants
  set member_avatar_key=split_part(member_avatar_url,'/cdn/',2)
  where member_avatar_key is null and member_avatar_url is not null
    and split_part(member_avatar_url,'/cdn/',2) like 'users/' || creator_id::text || '/image/%'
    and split_part(member_avatar_url,'/cdn/',2) !~ '[?#]'
    and position('..' in split_part(member_avatar_url,'/cdn/',2))=0;

create or replace function public.begin_commerce_community_avatar_upload(
  p_grant_id uuid,p_email text,p_session_token_hash text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  limits public.commerce_community_auth_limits%rowtype;
  email text := lower(trim(p_email));
  session_id uuid;
  current_day date := (now() at time zone 'UTC')::date;
begin
  select * into grant_row from public.commerce_access_grants where id=p_grant_id for update;
  if not found or grant_row.status<>'active' or (grant_row.expires_at is not null and grant_row.expires_at<=now())
    or email is null or lower(trim(grant_row.buyer_email))<>email
    or not exists(select 1 from public.commerce_products where id=grant_row.product_id and creator_id=grant_row.creator_id and kind in ('paid_community','membership')) then
    return jsonb_build_object('allowed',false);
  end if;
  select id into session_id from public.commerce_community_member_sessions
    where grant_id=p_grant_id and email_normalized=email and token_hash=p_session_token_hash
      and revoked_at is null and expires_at>now() for share;
  if session_id is null then return jsonb_build_object('allowed',false); end if;
  insert into public.commerce_community_auth_limits(grant_id) values(p_grant_id) on conflict do nothing;
  select * into strict limits from public.commerce_community_auth_limits where grant_id=p_grant_id for update;
  if limits.avatar_day<>current_day then
    update public.commerce_community_auth_limits set avatar_day=current_day,avatar_upload_count=0,updated_at=now()
      where grant_id=p_grant_id returning * into limits;
  end if;
  if limits.avatar_upload_count>=6 then return jsonb_build_object('allowed',false); end if;
  -- Count the attempt before R2 work; rejected/failed writes never refund this slot.
  update public.commerce_community_auth_limits set avatar_upload_count=avatar_upload_count+1,updated_at=now() where grant_id=p_grant_id;
  return jsonb_build_object('allowed',true);
end;
$$;

create or replace function public.register_commerce_community_avatar(
  p_grant_id uuid,p_email text,p_session_token_hash text,p_url text,p_key text
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  email text := lower(trim(p_email));
  session_id uuid;
  cleanup_keys jsonb := '[]'::jsonb;
begin
  select * into grant_row from public.commerce_access_grants where id=p_grant_id for update;
  if not found or grant_row.status<>'active' or (grant_row.expires_at is not null and grant_row.expires_at<=now())
    or email is null or lower(trim(grant_row.buyer_email))<>email
    or not exists(select 1 from public.commerce_products where id=grant_row.product_id and creator_id=grant_row.creator_id and kind in ('paid_community','membership')) then
    return jsonb_build_object('registered',false,'cleanupKeys','[]'::jsonb);
  end if;
  select id into session_id from public.commerce_community_member_sessions
    where grant_id=p_grant_id and email_normalized=email and token_hash=p_session_token_hash
      and revoked_at is null and expires_at>now() for share;
  if session_id is null then return jsonb_build_object('registered',false,'cleanupKeys','[]'::jsonb); end if;
  -- Only the narrow upload endpoint registers freshly generated creator-owned images.
  if p_key is null or p_url is null or length(p_key)>1024 or length(p_url)>2048
    or p_key not like 'users/' || grant_row.creator_id::text || '/image/%'
    or p_key !~ '^[A-Za-z0-9/._-]+$' or position('..' in p_key)>0
    or right(p_url,length('/cdn/' || p_key))<>'/cdn/' || p_key then
    return jsonb_build_object('registered',false,'cleanupKeys','[]'::jsonb);
  end if;
  if grant_row.member_avatar_upload_key is not null
    and grant_row.member_avatar_upload_key is distinct from grant_row.member_avatar_key
    and grant_row.member_avatar_upload_key<>p_key then
    cleanup_keys := jsonb_build_array(grant_row.member_avatar_upload_key);
  end if;
  update public.commerce_access_grants set member_avatar_upload_url=p_url,member_avatar_upload_key=p_key
    where id=p_grant_id;
  return jsonb_build_object('registered',true,'cleanupKeys',cleanup_keys);
end;
$$;

create or replace function public.save_commerce_community_preferences(
  p_grant_id uuid,p_email text,p_session_token_hash text,p_display_name text,
  p_notifications_enabled boolean,p_avatar_url text,p_update_avatar boolean default false
) returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  email text := lower(trim(p_email));
  session_id uuid;
  cleanup_keys jsonb := '[]'::jsonb;
  current_key text;
  pending_key text;
begin
  select * into grant_row from public.commerce_access_grants where id=p_grant_id for update;
  if not found or grant_row.status<>'active' or (grant_row.expires_at is not null and grant_row.expires_at<=now())
    or email is null or lower(trim(grant_row.buyer_email))<>email
    or not exists(select 1 from public.commerce_products where id=grant_row.product_id and creator_id=grant_row.creator_id and kind in ('paid_community','membership')) then
    return jsonb_build_object('saved',false,'cleanupKeys','[]'::jsonb);
  end if;
  select id into session_id from public.commerce_community_member_sessions
    where grant_id=p_grant_id and email_normalized=email and token_hash=p_session_token_hash
      and revoked_at is null and expires_at>now() for share;
  if session_id is null then return jsonb_build_object('saved',false,'cleanupKeys','[]'::jsonb); end if;
  if p_display_name is null or length(trim(p_display_name)) not between 1 and 120 or p_notifications_enabled is null then
    return jsonb_build_object('saved',false,'cleanupKeys','[]'::jsonb);
  end if;
  current_key := grant_row.member_avatar_key;
  pending_key := grant_row.member_avatar_upload_key;
  if coalesce(p_update_avatar,false) then
    if p_avatar_url is null then
      select coalesce(jsonb_agg(distinct value),'[]'::jsonb) into cleanup_keys
        from unnest(array[current_key,pending_key]) keys(value) where value is not null;
      grant_row.member_avatar_url := null;
      grant_row.member_avatar_key := null;
      grant_row.member_avatar_upload_url := null;
      grant_row.member_avatar_upload_key := null;
    elsif p_avatar_url=grant_row.member_avatar_url then
      -- Saving an already selected image must not discard a concurrent pending upload.
      null;
    elsif p_avatar_url=grant_row.member_avatar_upload_url and pending_key is not null then
      grant_row.member_avatar_url := grant_row.member_avatar_upload_url;
      grant_row.member_avatar_key := pending_key;
      grant_row.member_avatar_upload_url := null;
      grant_row.member_avatar_upload_key := null;
      if current_key is not null and current_key<>pending_key then cleanup_keys := jsonb_build_array(current_key); end if;
    else
      return jsonb_build_object('saved',false,'avatarDenied',true,'cleanupKeys','[]'::jsonb);
    end if;
  end if;
  update public.commerce_access_grants set member_name=trim(p_display_name),
    community_notifications_enabled=p_notifications_enabled,
    member_avatar_url=grant_row.member_avatar_url,member_avatar_key=grant_row.member_avatar_key,
    member_avatar_upload_url=grant_row.member_avatar_upload_url,member_avatar_upload_key=grant_row.member_avatar_upload_key
    where id=p_grant_id returning * into grant_row;
  return jsonb_build_object('saved',true,'member_name',grant_row.member_name,
    'member_avatar_url',grant_row.member_avatar_url,'community_notifications_enabled',grant_row.community_notifications_enabled,
    'cleanupKeys',cleanup_keys);
end;
$$;

revoke all on function public.begin_commerce_community_avatar_upload(uuid,text,text) from public,anon,authenticated;
revoke all on function public.register_commerce_community_avatar(uuid,text,text,text,text) from public,anon,authenticated;
revoke all on function public.save_commerce_community_preferences(uuid,text,text,text,boolean,text,boolean) from public,anon,authenticated;
grant execute on function public.begin_commerce_community_avatar_upload(uuid,text,text) to service_role;
grant execute on function public.register_commerce_community_avatar(uuid,text,text,text,text) to service_role;
grant execute on function public.save_commerce_community_preferences(uuid,text,text,text,boolean,text,boolean) to service_role;
notify pgrst, 'reload schema';
