-- Real PostgreSQL lifecycle contracts. R2 deletion happens only after committed RPC results.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  product_id uuid;
  v_grant_id uuid;
  email text := 'avatar-' || gen_random_uuid() || '@example.com';
  session_hash text := encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  key_a text;
  key_b text;
  key_c text;
  url_a text;
  url_b text;
  url_c text;
  result jsonb;
  attempt integer;
begin
  insert into auth.users(id,email) values(owner_id,'avatar-owner-' || owner_id || '@example.com');
  insert into public.commerce_products(creator_id,kind,status,slug,public_slug,title,description,pricing_type,price_amount,currency,settings)
    values(owner_id,'paid_community','published','avatar-' || gen_random_uuid(),'avatar-' || gen_random_uuid(),
      'Avatar lifecycle','Members only','free',0,'usd','{}') returning id into product_id;
  insert into public.commerce_access_grants(creator_id,product_id,order_id,buyer_email,token_hash,status,source)
    values(owner_id,product_id,null,email,encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'active','manual') returning id into v_grant_id;
  insert into public.commerce_community_member_sessions(grant_id,email_normalized,token_hash,expires_at)
    values(v_grant_id,email,session_hash,now()+interval '30 days');
  key_a := 'users/' || owner_id || '/image/a.webp'; url_a := 'https://example.com/cdn/' || key_a;
  key_b := 'users/' || owner_id || '/image/b.webp'; url_b := 'https://example.com/cdn/' || key_b;
  key_c := 'users/' || owner_id || '/image/c.webp'; url_c := 'https://example.com/cdn/' || key_c;

  result := public.begin_commerce_community_avatar_upload(v_grant_id,'wrong@example.com',session_hash);
  if (result->>'allowed')::boolean is true then raise exception 'Wrong email consumed an avatar slot'; end if;
  result := public.begin_commerce_community_avatar_upload(v_grant_id,email,repeat('0',64));
  if (result->>'allowed')::boolean is true then raise exception 'Unverified session consumed an avatar slot'; end if;
  for attempt in 1..6 loop
    result := public.begin_commerce_community_avatar_upload(v_grant_id,email,session_hash);
    if (result->>'allowed')::boolean is not true then raise exception 'Expected permitted upload %',attempt; end if;
  end loop;
  result := public.begin_commerce_community_avatar_upload(v_grant_id,email,session_hash);
  if (result->>'allowed')::boolean is true then raise exception 'More than six daily upload attempts permitted'; end if;
  if not exists(select 1 from public.commerce_community_auth_limits limits where limits.grant_id=v_grant_id and avatar_upload_count=6 and issued_count=0 and failed_attempts=0) then
    raise exception 'Avatar budget must be independent and retain failed upload attempts';
  end if;
  update public.commerce_community_auth_limits set avatar_day=(now() at time zone 'UTC')::date-1,issued_count=4,failed_attempts=13 where commerce_community_auth_limits.grant_id=v_grant_id;
  result := public.begin_commerce_community_avatar_upload(v_grant_id,email,session_hash);
  if (result->>'allowed')::boolean is not true or not exists(select 1 from public.commerce_community_auth_limits limits where limits.grant_id=v_grant_id and avatar_upload_count=1 and issued_count=4 and failed_attempts=13) then
    raise exception 'Avatar day reset changed independent OTP accounting';
  end if;

  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_a,key_a);
  if (result->>'registered')::boolean is not true or result->'cleanupKeys'<>'[]'::jsonb then raise exception 'Initial pending upload registration failed'; end if;
  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_b,key_b);
  if result->'cleanupKeys'<>jsonb_build_array(key_a) then raise exception 'Replacement must clean only superseded pending upload'; end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'New name',false,url_a,true);
  if (result->>'saved')::boolean is true or (result->>'avatarDenied')::boolean is not true then raise exception 'Stale pending upload URL was accepted'; end if;
  if (select member_name from public.commerce_access_grants where id=v_grant_id)='New name' then raise exception 'Denied avatar save partially changed preferences'; end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'New name',false,url_b,true);
  if (result->>'saved')::boolean is not true or result->>'member_avatar_url'<>url_b or result->'cleanupKeys'<>'[]'::jsonb then raise exception 'Pending avatar promotion failed'; end if;
  if not exists(select 1 from public.commerce_access_grants where id=v_grant_id and member_avatar_key=key_b and member_avatar_upload_key is null and member_avatar_upload_url is null and buyer_email=email and member_name='New name' and community_notifications_enabled=false) then
    raise exception 'Promotion must atomically save preferences, move key and preserve purchase email';
  end if;

  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_c,key_c);
  if result->'cleanupKeys'<>'[]'::jsonb then raise exception 'Registration must not clean current avatar'; end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Name only',true,url_b,true);
  if result->'cleanupKeys'<>'[]'::jsonb or not exists(select 1 from public.commerce_access_grants where id=v_grant_id and member_avatar_upload_key=key_c and member_avatar_key=key_b) then
    raise exception 'Saving current avatar must preserve another tab pending upload';
  end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'No avatar update',false,null,false);
  if result->>'member_avatar_url'<>url_b or not exists(select 1 from public.commerce_access_grants where id=v_grant_id and member_avatar_upload_key=key_c) then raise exception 'Omitted avatar intent changed pointers'; end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Promoted',true,url_c,true);
  if result->'cleanupKeys'<>jsonb_build_array(key_b) then raise exception 'Promotion must clean old current avatar only'; end if;
  -- A stale tab cannot restore a previously cleared/cleaned avatar URL.
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Stale',true,url_b,true);
  if (result->>'saved')::boolean is true then raise exception 'Stale current avatar restored after rotation'; end if;
  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_a,key_a);
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Removed',false,null,true);
  if (result->>'saved')::boolean is not true or jsonb_array_length(result->'cleanupKeys')<>2 or not (result->'cleanupKeys' ? key_a and result->'cleanupKeys' ? key_c) then raise exception 'Removal must clean both current and pending keys'; end if;
  if not exists(select 1 from public.commerce_access_grants where id=v_grant_id and member_avatar_url is null and member_avatar_key is null and member_avatar_upload_url is null and member_avatar_upload_key is null) then raise exception 'Removal left avatar pointers'; end if;
  -- Defend rows written by the previous deployment where pending and current may match.
  update public.commerce_access_grants set member_avatar_url=url_a,member_avatar_key=key_a,member_avatar_upload_url=url_a,member_avatar_upload_key=key_a where id=v_grant_id;
  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_b,key_b);
  if result->'cleanupKeys'<>'[]'::jsonb then raise exception 'Registration deleted a still-current legacy key'; end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Clear duplicates',true,null,true);
  if jsonb_array_length(result->'cleanupKeys')<>2 then raise exception 'Distinct pointers must both be cleaned'; end if;
  update public.commerce_access_grants set member_avatar_url=url_a,member_avatar_key=key_a,member_avatar_upload_url=url_a,member_avatar_upload_key=key_a where id=v_grant_id;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Dedup',true,null,true);
  if result->'cleanupKeys'<>jsonb_build_array(key_a) then raise exception 'Duplicate current/pending cleanup must deduplicate'; end if;

  update public.commerce_community_member_sessions set revoked_at=now() where token_hash=session_hash;
  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_a,key_a);
  if (result->>'registered')::boolean is true then raise exception 'Revoked session registered an avatar'; end if;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Denied',true,null,false);
  if (result->>'saved')::boolean is true then raise exception 'Revoked session saved preferences'; end if;
  update public.commerce_community_member_sessions set revoked_at=null,expires_at=now()-interval '1 second',created_at=now()-interval '1 day' where token_hash=session_hash;
  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_a,key_a);
  if (result->>'registered')::boolean is true then raise exception 'Expired session registered an avatar'; end if;
  update public.commerce_community_member_sessions set expires_at=now()+interval '29 days' where token_hash=session_hash;
  update public.commerce_access_grants set status='revoked' where id=v_grant_id;
  result := public.save_commerce_community_preferences(v_grant_id,email,session_hash,'Denied',true,null,false);
  if (result->>'saved')::boolean is true then raise exception 'Revoked grant saved preferences'; end if;
  update public.commerce_access_grants set status='active',expires_at=now()-interval '1 second' where id=v_grant_id;
  result := public.register_commerce_community_avatar(v_grant_id,email,session_hash,url_a,key_a);
  if (result->>'registered')::boolean is true then raise exception 'Expired grant registered an avatar'; end if;

  if has_function_privilege('anon','public.begin_commerce_community_avatar_upload(uuid,text,text)','EXECUTE')
    or has_function_privilege('authenticated','public.register_commerce_community_avatar(uuid,text,text,text,text)','EXECUTE')
    or has_function_privilege('anon','public.save_commerce_community_preferences(uuid,text,text,text,boolean,text,boolean)','EXECUTE') then
    raise exception 'Avatar lifecycle functions must remain service-role only';
  end if;
end;
$$;
rollback;
