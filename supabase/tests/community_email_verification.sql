-- Grant-scoped member authentication contract; all fixtures and queued mail roll back.
begin;
do $$
declare
  owner_id uuid := gen_random_uuid();
  product_id uuid;
  v_grant_id uuid;
  challenge_id uuid := gen_random_uuid();
  second_id uuid := gen_random_uuid();
  next_id uuid;
  result jsonb;
  attempt integer;
  issue integer;
  email text := 'community-otp-' || gen_random_uuid() || '@example.com';
begin
  insert into auth.users(id,email) values(owner_id,'otp-owner-' || owner_id || '@example.com');
  insert into public.commerce_products(creator_id,kind,status,slug,public_slug,title,description,pricing_type,price_amount,currency,settings)
    values(owner_id,'paid_community','published','otp-' || gen_random_uuid(),'otp-' || gen_random_uuid(),
      'Private community','Members only','free',0,'usd','{}') returning id into product_id;
  insert into public.commerce_access_grants(creator_id,product_id,order_id,buyer_email,token_hash,status,source)
    values(owner_id,product_id,null,email,encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'active','manual') returning id into v_grant_id;

  result := public.issue_commerce_community_email_code(v_grant_id,'wrong@example.com',challenge_id,repeat('a',64),'{}');
  if coalesce((result->>'issued')::boolean,false) or exists(select 1 from public.commerce_community_email_challenges where id=challenge_id) then
    raise exception 'Wrong email must never issue a challenge';
  end if;
  result := public.issue_commerce_community_email_code(v_grant_id,email,challenge_id,repeat('a',64),jsonb_build_object('challengeId',challenge_id,'codeCiphertext','encrypted-code'));
  if (result->>'issued')::boolean is not true then raise exception 'Legacy manual grant must issue a code'; end if;
  if not exists(select 1 from public.email_outbox where event_key='community-email-otp:' || challenge_id::text and event_type='community_email_otp' and category='transactional') then
    raise exception 'Challenge issuance must atomically persist budgeted transactional email';
  end if;
  result := public.issue_commerce_community_email_code(v_grant_id,email,second_id,repeat('b',64),'{}');
  if (result->>'issued')::boolean is true or result->>'challenge_id' <> challenge_id::text then raise exception 'Resend cooldown must preserve existing code'; end if;

  result := public.consume_commerce_community_email_code(v_grant_id,email,challenge_id,repeat('b',64),repeat('c',64),now()+interval '30 days');
  if (result->>'verified')::boolean is true or (select failed_attempts from public.commerce_community_email_challenges where id=challenge_id) <> 1 then
    raise exception 'Wrong code must atomically count a failure without a session';
  end if;
  result := public.consume_commerce_community_email_code(v_grant_id,email,challenge_id,repeat('a',64),repeat('c',64),now()+interval '60 days');
  if (result->>'verified')::boolean is not true then raise exception 'Correct unused code must verify'; end if;
  if not exists(select 1 from public.commerce_community_member_sessions where grant_id=v_grant_id and token_hash=repeat('c',64) and email_normalized=email and expires_at<=now()+interval '30 days') then
    raise exception 'Verified session must bind grant/email and cap lifetime';
  end if;
  result := public.consume_commerce_community_email_code(v_grant_id,email,challenge_id,repeat('a',64),repeat('d',64),now()+interval '30 days');
  if (result->>'verified')::boolean is true or exists(select 1 from public.commerce_community_member_sessions where token_hash=repeat('d',64)) then
    raise exception 'Consumed code must not mint another session';
  end if;

  update public.commerce_community_auth_limits set last_issued_at=now()-interval '61 seconds' where commerce_community_auth_limits.grant_id=v_grant_id;
  result := public.issue_commerce_community_email_code(v_grant_id,email,second_id,repeat('b',64),'{}');
  if (result->>'issued')::boolean is not true then raise exception 'Resend after cooldown must issue'; end if;
  result := public.consume_commerce_community_email_code(v_grant_id,'wrong@example.com',second_id,repeat('b',64),repeat('e',64),now()+interval '30 days');
  if (result->>'verified')::boolean is true then raise exception 'Code must bind the immutable purchase email'; end if;
  -- An insert failure must roll back consumption as part of the same transaction.
  begin
    perform public.consume_commerce_community_email_code(v_grant_id,email,second_id,repeat('b',64),repeat('c',64),now()+interval '30 days');
    raise exception 'Expected duplicate session hash to fail';
  exception when unique_violation then null;
  end;
  if (select consumed_at from public.commerce_community_email_challenges where id=second_id) is not null then
    raise exception 'Failed session insertion consumed the code';
  end if;
  update public.commerce_access_grants set status='revoked' where id=v_grant_id;
  result := public.consume_commerce_community_email_code(v_grant_id,email,second_id,repeat('b',64),repeat('e',64),now()+interval '30 days');
  if (result->>'verified')::boolean is true then raise exception 'Revoked grant must not verify'; end if;
  update public.commerce_access_grants set status='active',expires_at=now()-interval '1 second' where id=v_grant_id;
  result := public.consume_commerce_community_email_code(v_grant_id,email,second_id,repeat('b',64),repeat('e',64),now()+interval '30 days');
  if (result->>'verified')::boolean is true then raise exception 'Expired grant must not verify'; end if;
  update public.commerce_access_grants set expires_at=null where id=v_grant_id;
  update public.commerce_community_email_challenges set expires_at=now()-interval '1 second',created_at=now()-interval '10 minutes' where id=second_id;
  result := public.consume_commerce_community_email_code(v_grant_id,email,second_id,repeat('b',64),repeat('e',64),now()+interval '30 days');
  if (result->>'verified')::boolean is true then raise exception 'Expired code must not verify'; end if;

  -- New challenges must not reset the grant's daily failure cap or exceed six sends.
  for issue in 3..6 loop
    next_id := gen_random_uuid();
    update public.commerce_community_auth_limits set last_issued_at=now()-interval '61 seconds' where commerce_community_auth_limits.grant_id=v_grant_id;
    result := public.issue_commerce_community_email_code(v_grant_id,email,next_id,repeat('a',64),'{}');
    if (result->>'issued')::boolean is not true then raise exception 'Expected issue % within cap',issue; end if;
    for attempt in 1..5 loop
      perform public.consume_commerce_community_email_code(v_grant_id,email,next_id,repeat('b',64),encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),now()+interval '30 days');
    end loop;
    result := public.consume_commerce_community_email_code(v_grant_id,email,next_id,repeat('a',64),repeat('f',64),now()+interval '30 days');
    if (result->>'verified')::boolean is true then raise exception 'Exhausted challenge must reject even correct code'; end if;
  end loop;
  if (select failed_attempts from public.commerce_community_auth_limits where commerce_community_auth_limits.grant_id=v_grant_id) > 20 then raise exception 'Aggregate failures must remain bounded'; end if;
  update public.commerce_community_auth_limits set failed_attempts=0 where commerce_community_auth_limits.grant_id=v_grant_id;
  update public.commerce_community_auth_limits set last_issued_at=now()-interval '61 seconds' where commerce_community_auth_limits.grant_id=v_grant_id;
  result := public.issue_commerce_community_email_code(v_grant_id,email,gen_random_uuid(),repeat('a',64),'{}');
  if (result->>'issued')::boolean is true then raise exception 'Daily issuance cap must survive resends'; end if;
  if (select count(*) from public.commerce_community_member_sessions where commerce_community_member_sessions.grant_id=v_grant_id) <> 1 then raise exception 'Only the original successful session may exist'; end if;

  if has_table_privilege('anon','public.commerce_community_email_challenges','SELECT')
    or has_table_privilege('authenticated','public.commerce_community_member_sessions','SELECT')
    or has_function_privilege('anon','public.issue_commerce_community_email_code(uuid,text,uuid,text,jsonb)','EXECUTE')
    or has_function_privilege('authenticated','public.consume_commerce_community_email_code(uuid,text,uuid,text,text,timestamptz)','EXECUTE') then
    raise exception 'Community auth must remain service-role only';
  end if;
end;
$$;
rollback;
