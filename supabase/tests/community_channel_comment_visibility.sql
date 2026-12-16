-- Rollback-only defense-in-depth checks for the member-comment insertion race.
begin;
insert into auth.users(id,email) values ('d3140000-0000-4000-8000-000000000001','comment-visibility-owner@example.test');
insert into public.commerce_products(id,creator_id,kind,slug,public_slug,title,settings,pricing_type)
values ('d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','membership','comment-visibility','comment-visibility','Comment visibility','{}','free');
insert into public.commerce_access_grants(id,product_id,creator_id,buyer_email,token_hash,source)
values ('d3140000-0000-4000-8000-000000000003','d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','comment-member@example.test',repeat('b',64),'manual');
insert into public.commerce_community_posts(id,product_id,creator_id,author_kind,author_name,body)
values ('d3140000-0000-4000-8000-000000000004','d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','creator','Creator','Visible parent');
-- A member can comment while the parent is published.
insert into public.commerce_community_comments(id,post_id,product_id,creator_id,access_grant_id,author_kind,author_name,body)
values ('d3140000-0000-4000-8000-000000000005','d3140000-0000-4000-8000-000000000004','d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','d3140000-0000-4000-8000-000000000003','member','Member','Visible comment');
update public.commerce_community_posts set moderation_status='hidden' where id='d3140000-0000-4000-8000-000000000004';
do $$ begin
 begin
  insert into public.commerce_community_comments(post_id,product_id,creator_id,access_grant_id,author_kind,author_name,body)
  values ('d3140000-0000-4000-8000-000000000004','d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','d3140000-0000-4000-8000-000000000003','member','Member','Hidden-parent bypass');
  raise exception 'Member comment was accepted under a hidden parent';
 exception when check_violation then null; end;
end $$;
-- Creator replies on hidden posts and moderation of existing member comments remain valid.
insert into public.commerce_community_comments(post_id,product_id,creator_id,author_kind,author_name,body)
values ('d3140000-0000-4000-8000-000000000004','d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','creator','Creator','Private moderation reply');
update public.commerce_community_comments set moderation_status='hidden' where id='d3140000-0000-4000-8000-000000000005';
update public.commerce_community_posts set moderation_status='removed' where id='d3140000-0000-4000-8000-000000000004';
do $$ begin
 begin
  insert into public.commerce_community_comments(post_id,product_id,creator_id,access_grant_id,author_kind,author_name,body)
  values ('d3140000-0000-4000-8000-000000000004','d3140000-0000-4000-8000-000000000002','d3140000-0000-4000-8000-000000000001','d3140000-0000-4000-8000-000000000003','member','Member','Removed-parent bypass');
  raise exception 'Member comment was accepted under a removed parent';
 exception when check_violation then null; end;
end $$;
rollback;
