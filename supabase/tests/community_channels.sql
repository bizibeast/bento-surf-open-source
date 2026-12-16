-- Synthetic, rollback-only scope/permissions tests. Run after the channel migration.
begin;
insert into auth.users(id,email) values
 ('d3120000-0000-4000-8000-000000000001','channel-owner@example.test'),
 ('d3120000-0000-4000-8000-000000000002','channel-other@example.test');
insert into public.commerce_products(id,creator_id,kind,slug,public_slug,title,settings,pricing_type)
values
 ('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001','paid_community','channel-one','channel-one','One','{"allowMemberPosts":true}','free'),
 ('d3120000-0000-4000-8000-000000000004','d3120000-0000-4000-8000-000000000002','membership','channel-two','channel-two','Two','{}','free');
insert into public.commerce_access_grants(id,product_id,creator_id,buyer_email,token_hash,source) values
 ('d3120000-0000-4000-8000-000000000005','d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001','member@example.test',repeat('a',64),'manual');
do $$ declare first_channel uuid; second_channel uuid; post_id uuid; i integer; begin
 select id into strict first_channel from public.commerce_community_channels where product_id='d3120000-0000-4000-8000-000000000003' and name='General';
 select id into strict second_channel from public.commerce_community_channels where product_id='d3120000-0000-4000-8000-000000000004' and name='General';
 if has_table_privilege('authenticated','public.commerce_community_channels','INSERT')
   or has_table_privilege('authenticated','public.commerce_community_channels','UPDATE')
   or has_table_privilege('anon','public.commerce_community_channels','SELECT') then
   raise exception 'Channels have public/client write grants';
 end if;
 if not (select relrowsecurity from pg_class where oid='public.commerce_community_channels'::regclass) then raise exception 'Missing channel RLS'; end if;
 begin
   insert into public.commerce_community_channels(product_id,creator_id,name)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000002','Wrong owner');
   raise exception 'Cross-owner channel accepted';
 exception when foreign_key_violation then null; end;
 begin
   insert into public.commerce_community_posts(product_id,creator_id,channel_id,author_kind,author_name,body)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001',second_channel,'creator','Owner','Wrong channel');
   raise exception 'Cross-community post accepted';
 exception when foreign_key_violation then null; end;
 insert into public.commerce_community_posts(product_id,creator_id,author_kind,author_name,body)
   values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001','creator','Owner','Legacy default') returning id into post_id;
 if not exists(select 1 from public.commerce_community_posts where id=post_id and channel_id=first_channel) then raise exception 'Legacy/default channel missing'; end if;
 begin
   insert into public.commerce_community_comments(post_id,product_id,creator_id,author_kind,author_name,body)
     values(post_id,'d3120000-0000-4000-8000-000000000004','d3120000-0000-4000-8000-000000000002','creator','Other','Wrong post');
   raise exception 'Cross-community comment accepted';
 exception when foreign_key_violation then null; end;
 update public.commerce_community_channels set posting_mode='creator' where id=first_channel;
 begin
   insert into public.commerce_community_posts(product_id,creator_id,channel_id,access_grant_id,author_kind,author_name,body)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001',first_channel,'d3120000-0000-4000-8000-000000000005','member','Member','Announcement bypass');
   raise exception 'Member posted to creator-only channel';
 exception when check_violation then null; end;
 update public.commerce_community_channels set posting_mode='members' where id=first_channel;
 update public.commerce_products set settings='{"allowMemberPosts":false}' where id='d3120000-0000-4000-8000-000000000003';
 begin
   insert into public.commerce_community_posts(product_id,creator_id,channel_id,access_grant_id,author_kind,author_name,body)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001',first_channel,'d3120000-0000-4000-8000-000000000005','member','Member','Product rule bypass');
   raise exception 'Member posted despite product restriction';
 exception when check_violation then null; end;
 update public.commerce_products set settings='{}' where id='d3120000-0000-4000-8000-000000000003';
 update public.commerce_access_grants set expires_at=now()-interval '1 minute' where id='d3120000-0000-4000-8000-000000000005';
 begin
   insert into public.commerce_community_posts(product_id,creator_id,channel_id,access_grant_id,author_kind,author_name,body)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001',first_channel,'d3120000-0000-4000-8000-000000000005','member','Member','Expired member');
   raise exception 'Expired member posted';
 exception when check_violation then null; end;
 update public.commerce_community_channels set archived_at=now() where id=first_channel;
 begin
   insert into public.commerce_community_posts(product_id,creator_id,channel_id,author_kind,author_name,body)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001',first_channel,'creator','Owner','Archived post');
   raise exception 'Archived channel post accepted';
 exception when check_violation then null; end;
 begin
   insert into public.commerce_community_comments(post_id,product_id,creator_id,author_kind,author_name,body)
     values(post_id,'d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001','creator','Owner','Archived comment');
   raise exception 'Archived channel comment accepted';
 exception when check_violation then null; end;
 for i in 1..19 loop
   insert into public.commerce_community_channels(product_id,creator_id,name)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001','Channel '||i);
 end loop;
 begin
   insert into public.commerce_community_channels(product_id,creator_id,name)
     values('d3120000-0000-4000-8000-000000000003','d3120000-0000-4000-8000-000000000001','Overflow');
   raise exception 'Channel limit bypassed';
 exception when check_violation then null; end;
end $$;
delete from public.commerce_products where id='d3120000-0000-4000-8000-000000000003';
rollback;
