begin;

alter table public.commerce_products add constraint commerce_products_id_creator_unique unique(id, creator_id);
create table public.commerce_community_channels (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null,
  creator_id uuid not null references public.profiles(id) on delete cascade,
  name text not null check(length(btrim(name)) between 1 and 60),
  description text not null default '' check(length(description) <= 500),
  position integer not null default 0 check(position >= 0),
  posting_mode text not null default 'members' check(posting_mode in ('members','creator')),
  archived_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(id,product_id,creator_id),
  foreign key(product_id,creator_id) references public.commerce_products(id,creator_id) on delete cascade
);
create index commerce_community_channels_product_position_idx on public.commerce_community_channels(product_id,position,id);
create index commerce_community_channels_creator_idx on public.commerce_community_channels(creator_id);
alter table public.commerce_community_channels enable row level security;
revoke all on public.commerce_community_channels from public, anon, authenticated;
grant all on public.commerce_community_channels to service_role;
-- Owner views use server functions too; no member rows are available via the Data API.
-- Existing post/comment owner reads remain; mutations use the authenticated server APIs.
revoke insert,update,delete on public.commerce_community_posts,public.commerce_community_comments from anon,authenticated;

create function public.guard_commerce_community_channel()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare product_row public.commerce_products%rowtype;
begin
  if tg_op='UPDATE' and (new.product_id<>old.product_id or new.creator_id<>old.creator_id or new.position<>old.position) then
    raise exception 'Channel ownership and order cannot be reassigned' using errcode='23514';
  end if;
  select * into product_row from public.commerce_products where id=new.product_id for update;
  if not found or product_row.creator_id<>new.creator_id then
    raise exception 'Community not found' using errcode='23503';
  end if;
  if product_row.kind not in ('paid_community','membership') then
    raise exception 'This product does not include a community' using errcode='23514';
  end if;
  if tg_op='INSERT' then
    if (select count(*) from public.commerce_community_channels where product_id=new.product_id)>=20 then
      raise exception 'A community can have at most twenty channels' using errcode='23514';
    end if;
    select coalesce(max(position)+1,0) into new.position from public.commerce_community_channels where product_id=new.product_id;
  end if;
  return new;
end $$;
revoke all on function public.guard_commerce_community_channel() from public,anon,authenticated;
create trigger commerce_community_channel_guard before insert or update on public.commerce_community_channels
for each row execute function public.guard_commerce_community_channel();
create trigger commerce_community_channel_updated_at before update on public.commerce_community_channels
for each row execute function public.tg_set_updated_at();

insert into public.commerce_community_channels(product_id,creator_id,name,posting_mode)
select id,creator_id,'General',case when settings->'allowMemberPosts'='false'::jsonb then 'creator' else 'members' end
from public.commerce_products where kind in ('paid_community','membership');

-- Needed because creator-side product INSERT uses authenticated while channels are service-only.
-- No user inputs are accepted: the trigger derives its scope from the newly inserted product.
create function public.create_default_commerce_community_channel()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
begin
  if new.kind in ('paid_community','membership') and not exists(select 1 from public.commerce_community_channels where product_id=new.id) then
    insert into public.commerce_community_channels(product_id,creator_id,name,posting_mode)
    values(new.id,new.creator_id,'General',case when new.settings->'allowMemberPosts'='false'::jsonb then 'creator' else 'members' end);
  end if;
  return new;
end $$;
revoke all on function public.create_default_commerce_community_channel() from public,anon,authenticated;
create trigger commerce_products_default_community_channel after insert or update of kind on public.commerce_products
for each row execute function public.create_default_commerce_community_channel();

alter table public.commerce_community_posts add column channel_id uuid;
update public.commerce_community_posts post set channel_id=channel.id
from public.commerce_community_channels channel
where channel.product_id=post.product_id and channel.creator_id=post.creator_id;
alter table public.commerce_community_posts alter column channel_id set not null;
alter table public.commerce_community_posts add constraint commerce_community_posts_channel_scope_fk
 foreign key(channel_id,product_id,creator_id) references public.commerce_community_channels(id,product_id,creator_id) on delete restrict;
alter table public.commerce_community_posts add constraint commerce_community_posts_id_scope_unique unique(id,product_id,creator_id);
alter table public.commerce_community_comments add constraint commerce_community_comments_post_scope_fk
 foreign key(post_id,product_id,creator_id) references public.commerce_community_posts(id,product_id,creator_id) on delete cascade;
create index commerce_community_posts_channel_visible_idx on public.commerce_community_posts(channel_id,moderation_status,is_pinned desc,created_at desc);

create function public.guard_commerce_community_content_channel()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare channel_row public.commerce_community_channels%rowtype; grant_row public.commerce_access_grants%rowtype; product_settings jsonb; parent_channel_id uuid;
begin
  if tg_table_name='commerce_community_posts' then
    if new.channel_id is null then
      select id into new.channel_id from public.commerce_community_channels where product_id=new.product_id and creator_id=new.creator_id order by position,id limit 1;
    end if;
    select * into channel_row from public.commerce_community_channels where id=new.channel_id and product_id=new.product_id and creator_id=new.creator_id for share;
  else
    -- Lock the parent before the channel. A concurrent moderation UPDATE must
    -- commit before visibility is rechecked, or wait until this INSERT commits.
    -- Creator replies and relationship updates preserve their existing rules.
    if tg_op='INSERT' and new.author_kind='member' then
      select channel_id into parent_channel_id from public.commerce_community_posts
        where id=new.post_id and product_id=new.product_id and creator_id=new.creator_id
          and moderation_status='published' for share;
      if not found then raise exception 'This post is no longer available' using errcode='23514'; end if;
    else
      select channel_id into parent_channel_id from public.commerce_community_posts
        where id=new.post_id and product_id=new.product_id and creator_id=new.creator_id;
    end if;
    select * into channel_row from public.commerce_community_channels
      where id=parent_channel_id and product_id=new.product_id and creator_id=new.creator_id for share;
  end if;
  if not found then raise exception 'Channel not found' using errcode='23503'; end if;
  if channel_row.archived_at is not null then raise exception 'This channel is archived' using errcode='23514'; end if;
  if new.access_grant_id is not null then
    select * into grant_row from public.commerce_access_grants where id=new.access_grant_id and product_id=new.product_id and creator_id=new.creator_id;
    if not found then raise exception 'Member grant does not belong to community' using errcode='23503'; end if;
    if tg_op='INSERT' and (grant_row.status<>'active' or grant_row.expires_at<=now()) then raise exception 'Member access is not active' using errcode='23514'; end if;
  end if;
  if tg_table_name='commerce_community_posts' and new.author_kind='member' then
    select settings into product_settings from public.commerce_products where id=new.product_id;
    if channel_row.posting_mode='creator' or product_settings->'allowMemberPosts'='false'::jsonb then
      raise exception 'Only the creator can publish in this channel' using errcode='23514';
    end if;
  end if;
  return new;
end $$;
revoke all on function public.guard_commerce_community_content_channel() from public,anon,authenticated;
create trigger commerce_community_posts_channel_guard before insert or update of channel_id,product_id,creator_id on public.commerce_community_posts
for each row execute function public.guard_commerce_community_content_channel();
create trigger commerce_community_comments_channel_guard before insert or update of post_id,product_id,creator_id on public.commerce_community_comments
for each row execute function public.guard_commerce_community_content_channel();

commit;
