-- Run only on a disposable baseline database BEFORE the channels migration.
-- The migration intentionally commits; use a dedicated clone and discard it.
insert into auth.users(id,email) values('d3130000-0000-4000-8000-000000000001','channel-backfill@example.test');
insert into public.commerce_products(id,creator_id,kind,slug,public_slug,title,settings,pricing_type)
values('d3130000-0000-4000-8000-000000000002','d3130000-0000-4000-8000-000000000001','membership','legacy-channels','legacy-channels','Legacy','{"allowMemberPosts":false}','free');
insert into public.commerce_community_posts(id,product_id,creator_id,author_kind,author_name,body,is_pinned,resources)
values('d3130000-0000-4000-8000-000000000003','d3130000-0000-4000-8000-000000000002','d3130000-0000-4000-8000-000000000001','creator','Legacy owner','Keep this post',true,'[{"label":"Resource","url":"https://example.test/resource"}]');
\ir ../migrations/20261203063637_community_channels.sql

do $$ begin
 if not exists(select 1 from public.commerce_community_posts post join public.commerce_community_channels channel on channel.id=post.channel_id
  where post.id='d3130000-0000-4000-8000-000000000003' and post.body='Keep this post' and post.is_pinned
    and post.resources->0->>'label'='Resource' and channel.name='General' and channel.posting_mode='creator'
    and channel.product_id=post.product_id and channel.creator_id=post.creator_id) then
  raise exception 'Legacy post/default-channel backfill lost content or permissions';
 end if;
 if exists(select 1 from public.commerce_products product where product.kind in ('paid_community','membership') and not exists(select 1 from public.commerce_community_channels channel where channel.product_id=product.id)) then
  raise exception 'Existing community missing General';
 end if;
end $$;
\ir community_channels.sql
