-- Real PostgreSQL likes contracts. Fixtures and membership mutations roll back.
begin;
do $$
#variable_conflict use_variable
declare
  owner_id uuid := gen_random_uuid();
  foreign_owner uuid := gen_random_uuid();
  product_id uuid;
  foreign_product uuid;
  announcement_id uuid;
  foreign_channel uuid;
  post_id uuid;
  foreign_post uuid;
  member_id uuid;
  duplicate_member uuid;
  other_member uuid;
  foreign_member uuid;
  duplicate_order uuid;
  sample_member uuid;
  email text := 'like-member-' || gen_random_uuid() || '@example.com';
  other_email text := 'other-' || gen_random_uuid() || '@example.com';
  proof text := encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  duplicate_proof text := encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  other_proof text := encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  foreign_proof text := encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex');
  result jsonb;
  total bigint;
begin
  insert into auth.users(id,email) values(owner_id,owner_id || '@example.com'),(foreign_owner,foreign_owner || '@example.com');
  insert into public.commerce_products(creator_id,kind,status,slug,public_slug,title,description,pricing_type,price_amount,currency,settings)
    values(owner_id,'paid_community','published','likes-' || gen_random_uuid(),'likes-' || gen_random_uuid(),'Likes contract','Members only','free',0,'usd','{}') returning id into product_id;
  insert into public.commerce_products(creator_id,kind,status,slug,public_slug,title,description,pricing_type,price_amount,currency,settings)
    values(foreign_owner,'paid_community','published','likes-' || gen_random_uuid(),'likes-' || gen_random_uuid(),'Other community','Members only','free',0,'usd','{}') returning id into foreign_product;
  insert into public.commerce_community_channels(product_id,creator_id,name,posting_mode)
    values(product_id,owner_id,'Announcements','creator') returning id into announcement_id;
  select channel.id into foreign_channel from public.commerce_community_channels channel where channel.product_id=foreign_product limit 1;
  insert into public.commerce_community_posts(product_id,creator_id,channel_id,author_kind,author_name,body)
    values(product_id,owner_id,announcement_id,'creator','Owner','A community update') returning id into post_id;
  insert into public.commerce_community_posts(product_id,creator_id,channel_id,author_kind,author_name,body)
    values(foreign_product,foreign_owner,foreign_channel,'creator','Other owner','Foreign update') returning id into foreign_post;
  insert into public.commerce_access_grants(product_id,creator_id,buyer_email,token_hash,source)
    values(product_id,owner_id,email,encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'manual') returning id into member_id;
  insert into public.commerce_orders(product_id,creator_id,buyer_email,provider,currency)
    values(product_id,owner_id,email,'free','usd') returning id into duplicate_order;
  insert into public.commerce_access_grants(order_id,product_id,creator_id,buyer_email,token_hash,source)
    values(duplicate_order,product_id,owner_id,upper(email),encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'purchase') returning id into duplicate_member;
  insert into public.commerce_access_grants(product_id,creator_id,buyer_email,token_hash,source)
    values(product_id,owner_id,other_email,encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'manual') returning id into other_member;
  insert into public.commerce_access_grants(product_id,creator_id,buyer_email,token_hash,source)
    values(foreign_product,foreign_owner,email,encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'manual') returning id into foreign_member;
  insert into public.commerce_community_member_sessions(grant_id,email_normalized,token_hash,expires_at) values
    (member_id,email,proof,now()+interval '30 days'),(duplicate_member,email,duplicate_proof,now()+interval '30 days'),
    (other_member,other_email,other_proof,now()+interval '30 days'),(foreign_member,email,foreign_proof,now()+interval '30 days');

  result := public.set_commerce_community_post_like(member_id,email,proof,post_id,true);
  if result<>jsonb_build_object('post_id',post_id,'like_count',1,'liked_by_member',true) then raise exception 'Announcement update like failed: %',result; end if;
  result := public.set_commerce_community_post_like(member_id,email,proof,post_id,true);
  if (result->>'like_count')::bigint<>1 or (select count(*) from public.commerce_community_post_likes where commerce_community_post_likes.post_id=post_id)<>1 then raise exception 'Retried desired-like inserted a duplicate'; end if;
  result := public.set_commerce_community_post_like(duplicate_member,upper(email),duplicate_proof,post_id,true);
  if (result->>'like_count')::bigint<>1 or (select count(*) from public.commerce_community_post_likes where commerce_community_post_likes.post_id=post_id)<>2 then raise exception 'Repeated purchases inflated distinct-member likes'; end if;
  if not exists(select 1 from public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id],duplicate_member) summary where summary.liked_by_member and summary.like_count=1) then raise exception 'Same-email grant did not recognize existing member like'; end if;
  result := public.set_commerce_community_post_like(other_member,other_email,other_proof,post_id,false);
  if (result->>'like_count')::bigint<>1 or (result->>'liked_by_member')::boolean then raise exception 'Other email removed another member like'; end if;
  result := public.set_commerce_community_post_like(member_id,email,proof,post_id,false);
  if (result->>'like_count')::bigint<>0 or (result->>'liked_by_member')::boolean then raise exception 'Unlike did not remove all same-community same-email grant likes'; end if;
  result := public.set_commerce_community_post_like(member_id,email,proof,post_id,false);
  if (result->>'like_count')::bigint<>0 then raise exception 'Retried unlike was not idempotent'; end if;
  -- Creator-only posting never blocks member comments or reactions.
  insert into public.commerce_community_comments(post_id,product_id,creator_id,access_grant_id,author_kind,author_name,body)
    values(post_id,product_id,owner_id,member_id,'member','Member','Announcement comment');

  begin perform public.set_commerce_community_post_like(member_id,'wrong@example.com',proof,post_id,true); raise exception 'Wrong email liked'; exception when insufficient_privilege then null; end;
  begin perform public.set_commerce_community_post_like(member_id,email,repeat('0',64),post_id,true); raise exception 'Unverified session liked'; exception when insufficient_privilege then null; end;
  begin perform public.set_commerce_community_post_like(foreign_member,email,foreign_proof,post_id,true); raise exception 'Foreign community liked'; exception when insufficient_privilege then null; end;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,foreign_post,true); raise exception 'Foreign post liked'; exception when insufficient_privilege then null; end;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,null); raise exception 'Null desired state accepted'; exception when invalid_parameter_value then null; end;
  update public.commerce_community_member_sessions set revoked_at=now() where token_hash=proof;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,true); raise exception 'Revoked session liked'; exception when insufficient_privilege then null; end;
  update public.commerce_community_member_sessions set revoked_at=null,created_at=now()-interval '1 day',expires_at=now()-interval '1 second' where token_hash=proof;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,true); raise exception 'Expired session liked'; exception when insufficient_privilege then null; end;
  update public.commerce_community_member_sessions set expires_at=now()+interval '29 days' where token_hash=proof;
  update public.commerce_access_grants set status='revoked' where id=member_id;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,true); raise exception 'Revoked grant liked'; exception when insufficient_privilege then null; end;
  update public.commerce_access_grants set status='active',expires_at=now()-interval '1 second' where id=member_id;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,true); raise exception 'Expired grant liked'; exception when insufficient_privilege then null; end;
  update public.commerce_access_grants set expires_at=null where id=member_id;
  result := public.set_commerce_community_post_like(member_id,email,proof,post_id,true);
  update public.commerce_community_posts set moderation_status='hidden' where id=post_id;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,false); raise exception 'Hidden post accepted a reaction'; exception when insufficient_privilege then null; end;
  if exists(select 1 from public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id],member_id)) then raise exception 'Member summaries leaked hidden post'; end if;
  if not exists(select 1 from public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id],null) summary where summary.like_count=1 and not summary.liked_by_member) then raise exception 'Owner moderation summary missing'; end if;
  update public.commerce_community_posts set moderation_status='published' where id=post_id;
  update public.commerce_community_channels set archived_at=now() where id=announcement_id;
  begin perform public.set_commerce_community_post_like(member_id,email,proof,post_id,true); raise exception 'Archived channel accepted a reaction'; exception when insufficient_privilege then null; end;
  if exists(select 1 from public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id],member_id)) then raise exception 'Member summaries leaked archived channel'; end if;
  update public.commerce_community_channels set archived_at=null where id=announcement_id;
  if (select count(*) from public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id,foreign_post],null))<>1 then raise exception 'Summary crossed creator/product scope'; end if;
  begin perform public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id],foreign_member); raise exception 'Foreign grant summarized member state'; exception when insufficient_privilege then null; end;
  begin perform public.get_commerce_community_like_summaries(product_id,owner_id,array_fill(post_id,array[101]),null); raise exception 'More than one hundred post IDs accepted'; exception when invalid_parameter_value then null; end;
  begin insert into public.commerce_community_post_likes(post_id,access_grant_id,product_id,creator_id) values(post_id,foreign_member,product_id,owner_id); raise exception 'Table scope integrity bypassed'; exception when foreign_key_violation or check_violation then null; end;

  -- Seed historical internal rows, then aggregate inside SQL instead of a REST row cap.
  with members as (
    insert into public.commerce_access_grants(product_id,creator_id,buyer_email,token_hash,source)
      select product_id,owner_id,'aggregate-' || owner_id || '-' || number || '@example.com',
        encode(extensions.digest(gen_random_uuid()::text,'sha256'),'hex'),'manual' from generate_series(1,1005) number returning id
  ) insert into public.commerce_community_post_likes(post_id,access_grant_id,product_id,creator_id)
      select post_id,id,product_id,owner_id from members;
  select summary.like_count into total from public.get_commerce_community_like_summaries(product_id,owner_id,array[post_id],member_id) summary;
  if total<>1006 then raise exception 'SQL count truncated more than 1000 likes: %',total; end if;
  select likes.access_grant_id into sample_member from public.commerce_community_post_likes likes where likes.post_id=post_id and likes.access_grant_id<>member_id limit 1;
  delete from public.commerce_access_grants where id=sample_member;
  if exists(select 1 from public.commerce_community_post_likes where access_grant_id=sample_member) then raise exception 'Deleted grants left likes'; end if;
  delete from public.commerce_community_posts where id=post_id;
  if exists(select 1 from public.commerce_community_post_likes where commerce_community_post_likes.post_id=post_id) then raise exception 'Deleted posts left likes'; end if;

  if not (select relrowsecurity from pg_class where oid='public.commerce_community_post_likes'::regclass)
    or has_table_privilege('anon','public.commerce_community_post_likes','SELECT,INSERT,UPDATE,DELETE')
    or has_table_privilege('authenticated','public.commerce_community_post_likes','SELECT,INSERT,UPDATE,DELETE')
    or has_function_privilege('anon','public.set_commerce_community_post_like(uuid,text,text,uuid,boolean)','EXECUTE')
    or has_function_privilege('authenticated','public.set_commerce_community_post_like(uuid,text,text,uuid,boolean)','EXECUTE')
    or has_function_privilege('anon','public.get_commerce_community_like_summaries(uuid,uuid,uuid[],uuid)','EXECUTE')
    or has_function_privilege('authenticated','public.get_commerce_community_like_summaries(uuid,uuid,uuid[],uuid)','EXECUTE') then
    raise exception 'Like data or mutation APIs are exposed to clients';
  end if;
end;
$$;
rollback;
