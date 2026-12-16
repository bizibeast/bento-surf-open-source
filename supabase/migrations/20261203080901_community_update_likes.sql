begin;

alter table public.commerce_access_grants
  add constraint commerce_access_grants_id_product_creator_unique unique(id,product_id,creator_id);

create table public.commerce_community_post_likes (
  post_id uuid not null,
  access_grant_id uuid not null,
  product_id uuid not null,
  creator_id uuid not null,
  created_at timestamptz not null default now(),
  primary key(post_id,access_grant_id),
  foreign key(post_id,product_id,creator_id)
    references public.commerce_community_posts(id,product_id,creator_id) on delete cascade,
  foreign key(access_grant_id,product_id,creator_id)
    references public.commerce_access_grants(id,product_id,creator_id) on delete cascade
);
create index commerce_community_post_likes_grant_idx
  on public.commerce_community_post_likes(access_grant_id,post_id);
alter table public.commerce_community_post_likes enable row level security;
revoke all on public.commerce_community_post_likes from public,anon,authenticated;
grant all on public.commerce_community_post_likes to service_role;

-- Table integrity is independent of application projections. Member requests
-- additionally prove a dedicated verified session through the RPC below.
create function public.guard_commerce_community_post_like()
returns trigger language plpgsql set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  post_row public.commerce_community_posts%rowtype;
  channel_row public.commerce_community_channels%rowtype;
begin
  if tg_op='UPDATE' and (new.post_id<>old.post_id or new.access_grant_id<>old.access_grant_id
    or new.product_id<>old.product_id or new.creator_id<>old.creator_id) then
    raise exception 'Community like ownership cannot be reassigned' using errcode='23514';
  end if;
  select * into grant_row from public.commerce_access_grants
    where id=new.access_grant_id and product_id=new.product_id and creator_id=new.creator_id for share;
  if not found then raise exception 'Community like scope does not match' using errcode='23503'; end if;
  if grant_row.status<>'active' or grant_row.expires_at<=now() then
    raise exception 'Member access is not active' using errcode='23514';
  end if;
  select * into post_row from public.commerce_community_posts
    where id=new.post_id and product_id=new.product_id and creator_id=new.creator_id for update;
  if not found then raise exception 'Community like scope does not match' using errcode='23503'; end if;
  if post_row.moderation_status<>'published' then
    raise exception 'This community update is not available' using errcode='23514';
  end if;
  select * into channel_row from public.commerce_community_channels
    where id=post_row.channel_id and product_id=new.product_id and creator_id=new.creator_id for share;
  if not found or channel_row.archived_at is not null then
    raise exception 'This community update is not available' using errcode='23514';
  end if;
  return new;
end;
$$;
revoke all on function public.guard_commerce_community_post_like() from public,anon,authenticated;
create trigger commerce_community_post_likes_guard before insert or update
  on public.commerce_community_post_likes for each row execute function public.guard_commerce_community_post_like();

create function public.set_commerce_community_post_like(
  p_grant_id uuid,p_email text,p_session_token_hash text,p_post_id uuid,p_liked boolean
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  grant_row public.commerce_access_grants%rowtype;
  post_row public.commerce_community_posts%rowtype;
  channel_row public.commerce_community_channels%rowtype;
  session_id uuid;
  email text := lower(trim(p_email));
  total bigint;
  member_liked boolean;
begin
  if p_liked is null then raise exception 'Choose whether this update is liked' using errcode='22023'; end if;
  -- All member mutations lock in this order. A waiting lock rechecks the current
  -- row, so a preceding revoke, moderation or archive cannot be bypassed.
  -- SHARE also permits comments' grant foreign-key KEY SHARE check while a
  -- comment holds the parent; UPDATE here would form a grant/parent deadlock.
  select * into grant_row from public.commerce_access_grants where id=p_grant_id for share;
  if not found or grant_row.status<>'active' or grant_row.expires_at<=now()
    or email is null or lower(trim(grant_row.buyer_email))<>email
    or not exists(select 1 from public.commerce_products product where product.id=grant_row.product_id
      and product.creator_id=grant_row.creator_id and product.kind in ('paid_community','membership')) then
    raise exception 'This community update is not available.' using errcode='42501';
  end if;
  select id into session_id from public.commerce_community_member_sessions
    where grant_id=p_grant_id and email_normalized=email and token_hash=p_session_token_hash
      and revoked_at is null and expires_at>now() for share;
  if session_id is null then raise exception 'This community update is not available.' using errcode='42501'; end if;
  select * into post_row from public.commerce_community_posts
    where id=p_post_id and product_id=grant_row.product_id and creator_id=grant_row.creator_id for update;
  if not found or post_row.moderation_status<>'published' then
    raise exception 'This community update is not available.' using errcode='42501';
  end if;
  select * into channel_row from public.commerce_community_channels
    where id=post_row.channel_id and product_id=grant_row.product_id and creator_id=grant_row.creator_id for share;
  if not found or channel_row.archived_at is not null then
    raise exception 'This community update is not available.' using errcode='42501';
  end if;
  -- Announcement channels restrict publishing, not member reactions/comments.
  if p_liked then
    insert into public.commerce_community_post_likes(post_id,access_grant_id,product_id,creator_id)
      values(post_row.id,grant_row.id,grant_row.product_id,grant_row.creator_id)
      on conflict(post_id,access_grant_id) do nothing;
  else
    -- Repeated purchases can create several grants for the same verified person.
    delete from public.commerce_community_post_likes reaction using public.commerce_access_grants member
      where reaction.post_id=post_row.id and reaction.access_grant_id=member.id
        and member.product_id=grant_row.product_id and member.creator_id=grant_row.creator_id
        and lower(trim(member.buyer_email))=email;
  end if;
  select count(distinct lower(trim(member.buyer_email))),
    coalesce(bool_or(lower(trim(member.buyer_email))=email),false) into total,member_liked
    from public.commerce_community_post_likes reaction
    join public.commerce_access_grants member on member.id=reaction.access_grant_id
      and member.product_id=reaction.product_id and member.creator_id=reaction.creator_id
    where reaction.post_id=post_row.id;
  return jsonb_build_object('post_id',post_row.id,'like_count',total,'liked_by_member',member_liked);
end;
$$;

create function public.get_commerce_community_like_summaries(
  p_product_id uuid,p_creator_id uuid,p_post_ids uuid[],p_member_grant_id uuid default null
)
returns table(post_id uuid,like_count bigint,liked_by_member boolean)
language plpgsql security definer set search_path = '' as $$
declare
  member_email text;
begin
  if coalesce(cardinality(p_post_ids),0)>100 then
    raise exception 'Request at most one hundred community updates' using errcode='22023';
  end if;
  if p_member_grant_id is not null then
    select lower(trim(member.buyer_email)) into member_email from public.commerce_access_grants member
      where member.id=p_member_grant_id and member.product_id=p_product_id and member.creator_id=p_creator_id
        and member.status='active' and (member.expires_at is null or member.expires_at>now());
    if not found then raise exception 'This community update is not available.' using errcode='42501'; end if;
  end if;
  return query select post.id,count(distinct lower(trim(member.buyer_email))),
      coalesce(bool_or(lower(trim(member.buyer_email))=member_email),false)
    from public.commerce_community_posts post
    join public.commerce_community_channels channel on channel.id=post.channel_id
      and channel.product_id=post.product_id and channel.creator_id=post.creator_id
    join public.commerce_products product on product.id=post.product_id and product.creator_id=post.creator_id
      and product.kind in ('paid_community','membership')
    left join public.commerce_community_post_likes reaction on reaction.post_id=post.id
      and reaction.product_id=post.product_id and reaction.creator_id=post.creator_id
    left join public.commerce_access_grants member on member.id=reaction.access_grant_id
      and member.product_id=reaction.product_id and member.creator_id=reaction.creator_id
    where post.product_id=p_product_id and post.creator_id=p_creator_id and post.id=any(p_post_ids)
      and (p_member_grant_id is null or (post.moderation_status='published' and channel.archived_at is null))
    group by post.id;
end;
$$;

revoke all on function public.set_commerce_community_post_like(uuid,text,text,uuid,boolean) from public,anon,authenticated;
revoke all on function public.get_commerce_community_like_summaries(uuid,uuid,uuid[],uuid) from public,anon,authenticated;
grant execute on function public.set_commerce_community_post_like(uuid,text,text,uuid,boolean) to service_role;
grant execute on function public.get_commerce_community_like_summaries(uuid,uuid,uuid[],uuid) to service_role;
comment on table public.commerce_community_post_likes is
  'Private grant-scoped reactions. Public totals deduplicate verified member email across repeated purchases; identities are never returned.';

commit;
notify pgrst, 'reload schema';
