-- An access URL locates a membership; only an email-code session authorizes it.
alter table public.commerce_access_grants
  add column if not exists member_avatar_url text,
  add column if not exists member_avatar_upload_url text,
  add column if not exists member_avatar_upload_key text;

create table public.commerce_community_auth_limits (
  grant_id uuid primary key references public.commerce_access_grants(id) on delete cascade,
  day date not null default (now() at time zone 'UTC')::date,
  issued_count integer not null default 0 check (issued_count between 0 and 6),
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 20),
  last_issued_at timestamptz,
  updated_at timestamptz not null default now()
);

create table public.commerce_community_email_challenges (
  id uuid primary key,
  grant_id uuid not null references public.commerce_access_grants(id) on delete cascade,
  email_normalized text not null check (email_normalized=lower(trim(email_normalized)) and length(email_normalized) between 3 and 254),
  code_hash text not null check (code_hash ~ '^[a-f0-9]{64}$'),
  failed_attempts integer not null default 0 check (failed_attempts between 0 and 5),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default now()+interval '10 minutes',
  consumed_at timestamptz,
  superseded_at timestamptz,
  check (expires_at>created_at and expires_at<=created_at+interval '10 minutes')
);
create index commerce_community_email_challenges_grant_created_idx
  on public.commerce_community_email_challenges(grant_id,created_at desc);
create unique index commerce_community_email_challenges_current_idx
  on public.commerce_community_email_challenges(grant_id)
  where consumed_at is null and superseded_at is null;

create table public.commerce_community_member_sessions (
  id uuid primary key default gen_random_uuid(),
  grant_id uuid not null references public.commerce_access_grants(id) on delete cascade,
  email_normalized text not null check (email_normalized=lower(trim(email_normalized)) and length(email_normalized) between 3 and 254),
  token_hash text not null unique check (token_hash ~ '^[a-f0-9]{64}$'),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  revoked_at timestamptz,
  check (expires_at>created_at and expires_at<=created_at+interval '30 days')
);
create index commerce_community_member_sessions_grant_idx
  on public.commerce_community_member_sessions(grant_id,expires_at);

alter table public.commerce_community_auth_limits enable row level security;
alter table public.commerce_community_email_challenges enable row level security;
alter table public.commerce_community_member_sessions enable row level security;
revoke all on public.commerce_community_auth_limits,public.commerce_community_email_challenges,public.commerce_community_member_sessions from public,anon,authenticated;
grant all on public.commerce_community_auth_limits,public.commerce_community_email_challenges,public.commerce_community_member_sessions to service_role;

create or replace function public.issue_commerce_community_email_code(
  p_grant_id uuid,p_email text,p_challenge_id uuid,p_code_hash text,p_email_payload jsonb
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  limits public.commerce_community_auth_limits%rowtype;
  current_id uuid;
  current_day date := (now() at time zone 'UTC')::date;
  email text := lower(trim(p_email));
begin
  -- All issuance and consumption take locks in this order: grant, limits, challenge.
  select * into grant_row from public.commerce_access_grants where id=p_grant_id for update;
  if not found or grant_row.status<>'active' or (grant_row.expires_at is not null and grant_row.expires_at<=now())
    or email is null or lower(trim(grant_row.buyer_email))<>email
    or not exists(select 1 from public.commerce_products where id=grant_row.product_id and creator_id=grant_row.creator_id and kind in ('paid_community','membership')) then
    return jsonb_build_object('issued',false);
  end if;
  if p_code_hash is null or p_code_hash !~ '^[a-f0-9]{64}$' or p_challenge_id is null then raise exception 'Invalid verification challenge'; end if;
  insert into public.commerce_community_auth_limits(grant_id) values(p_grant_id) on conflict do nothing;
  select * into strict limits from public.commerce_community_auth_limits where grant_id=p_grant_id for update;
  if limits.day<>current_day then
    update public.commerce_community_auth_limits set day=current_day,issued_count=0,failed_attempts=0,updated_at=now() where grant_id=p_grant_id returning * into limits;
  end if;
  select id into current_id from public.commerce_community_email_challenges
    where grant_id=p_grant_id and email_normalized=email and consumed_at is null and superseded_at is null and expires_at>now() and failed_attempts<5;
  if limits.issued_count>=6 or limits.failed_attempts>=20 or limits.last_issued_at>now()-interval '60 seconds' then
    return jsonb_build_object('issued',false,'challenge_id',current_id);
  end if;
  update public.commerce_community_email_challenges set superseded_at=now()
    where grant_id=p_grant_id and consumed_at is null and superseded_at is null;
  insert into public.commerce_community_email_challenges(id,grant_id,email_normalized,code_hash)
    values(p_challenge_id,p_grant_id,email,p_code_hash);
  update public.commerce_community_auth_limits set issued_count=issued_count+1,last_issued_at=now(),updated_at=now() where grant_id=p_grant_id;
  insert into public.email_outbox(event_key,event_type,category,recipient_email,payload)
    values('community-email-otp:' || p_challenge_id::text,'community_email_otp','transactional',email,
      coalesce(p_email_payload,'{}'::jsonb) || jsonb_build_object('challengeId',p_challenge_id,'expiresInMinutes',10));
  -- Bounded cleanup: at most six codes and twenty failed attempts per grant/day.
  delete from public.commerce_community_email_challenges where grant_id=p_grant_id and expires_at<now()-interval '1 day';
  delete from public.commerce_community_member_sessions where grant_id=p_grant_id and expires_at<now()-interval '1 day';
  return jsonb_build_object('issued',true,'challenge_id',p_challenge_id);
end;
$$;

create or replace function public.consume_commerce_community_email_code(
  p_grant_id uuid,p_email text,p_challenge_id uuid,p_code_hash text,p_session_token_hash text,p_session_expires_at timestamptz
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  limits public.commerce_community_auth_limits%rowtype;
  challenge public.commerce_community_email_challenges%rowtype;
  current_day date := (now() at time zone 'UTC')::date;
  email text := lower(trim(p_email));
begin
  select * into grant_row from public.commerce_access_grants where id=p_grant_id for update;
  if not found or grant_row.status<>'active' or (grant_row.expires_at is not null and grant_row.expires_at<=now())
    or email is null or lower(trim(grant_row.buyer_email))<>email
    or not exists(select 1 from public.commerce_products where id=grant_row.product_id and creator_id=grant_row.creator_id and kind in ('paid_community','membership')) then
    return jsonb_build_object('verified',false);
  end if;
  select * into limits from public.commerce_community_auth_limits where grant_id=p_grant_id for update;
  if not found then return jsonb_build_object('verified',false); end if;
  if limits.day<>current_day then
    update public.commerce_community_auth_limits set day=current_day,issued_count=0,failed_attempts=0,updated_at=now() where grant_id=p_grant_id returning * into limits;
  end if;
  if limits.failed_attempts>=20 then return jsonb_build_object('verified',false); end if;
  select * into challenge from public.commerce_community_email_challenges
    where id=p_challenge_id and grant_id=p_grant_id and email_normalized=email for update;
  if not found or challenge.consumed_at is not null or challenge.superseded_at is not null or challenge.expires_at<=now() or challenge.failed_attempts>=5 then
    return jsonb_build_object('verified',false);
  end if;
  if p_code_hash is null or p_code_hash<>challenge.code_hash then
    update public.commerce_community_email_challenges set failed_attempts=failed_attempts+1 where id=challenge.id;
    update public.commerce_community_auth_limits set failed_attempts=failed_attempts+1,updated_at=now() where grant_id=p_grant_id;
    return jsonb_build_object('verified',false);
  end if;
  if p_session_token_hash is null or p_session_token_hash !~ '^[a-f0-9]{64}$' or p_session_expires_at is null or p_session_expires_at<=now() then
    raise exception 'Invalid verification session';
  end if;
  update public.commerce_community_email_challenges set consumed_at=now() where id=challenge.id;
  insert into public.commerce_community_member_sessions(grant_id,email_normalized,token_hash,expires_at)
    values(p_grant_id,email,p_session_token_hash,least(p_session_expires_at,now()+interval '30 days'));
  return jsonb_build_object('verified',true);
end;
$$;

revoke all on function public.issue_commerce_community_email_code(uuid,text,uuid,text,jsonb) from public,anon,authenticated;
revoke all on function public.consume_commerce_community_email_code(uuid,text,uuid,text,text,timestamptz) from public,anon,authenticated;
grant execute on function public.issue_commerce_community_email_code(uuid,text,uuid,text,jsonb) to service_role;
grant execute on function public.consume_commerce_community_email_code(uuid,text,uuid,text,text,timestamptz) to service_role;

-- Verification mail must be claimed before other transactions, without changing budgets.
create or replace function public.claim_email_outbox(p_limit integer default 25)
returns setof public.email_outbox language plpgsql security definer set search_path = '' as $$
begin
  return query with claimed as (
    select outbox.id from public.email_outbox outbox
    where ((outbox.status='pending' and outbox.available_at<=now()) or
      (outbox.status='processing' and outbox.updated_at<=now()-interval '10 minutes')) and outbox.attempts<5
    order by case when outbox.event_type='community_email_otp' then 0 when outbox.category='transactional' then 1 else 2 end,
      outbox.available_at,outbox.created_at
    for update skip locked limit greatest(1,least(coalesce(p_limit,25),100))
  ) update public.email_outbox outbox set status='processing',attempts=outbox.attempts+1,updated_at=now()
    from claimed where outbox.id=claimed.id returning outbox.*;
end;
$$;
revoke all on function public.claim_email_outbox(integer) from public,anon,authenticated;
grant execute on function public.claim_email_outbox(integer) to service_role;
notify pgrst, 'reload schema';
