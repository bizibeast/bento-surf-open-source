-- Transaction-only staging verification. Synthetic users and drafts are rolled back.
begin;
set local request.jwt.claims = '{"role":"service_role"}';
do $$
declare
  owner_id uuid := gen_random_uuid();
  other_id uuid := gen_random_uuid();
  evidence_id uuid := gen_random_uuid();
  first_result record;
  retry_result record;
  refs jsonb;
begin
  insert into auth.users(id,email) values
    (owner_id,'mcp-smoke-' || left(owner_id::text,8) || '@example.invalid'),
    (other_id,'mcp-smoke-' || left(other_id::text,8) || '@example.invalid');
  update public.profiles set plan_id='creator',workspace_status='active' where id in (owner_id,other_id);
  insert into public.creator_brain_items(id,user_id,kind,title,content,provenance,status)
    values(evidence_id,owner_id,'instruction','Writing voice','Use short sentences.','creator','confirmed');
  refs := jsonb_build_object('brainDocumentIds',jsonb_build_array(evidence_id),
    'brainSourceIds','[]'::jsonb,'analyticsPostIds','[]'::jsonb);
  select * into first_result from public.save_mcp_draft_atomic(owner_id,'smoke-1',repeat('a',64),
    'An Instagram script','Script','[]','UTC','{}','{}','{}','script',refs);
  if first_result.post_status <> 'draft' or first_result.replayed then raise exception 'Incorrect first receipt'; end if;
  if not exists(select 1 from public.social_posts where id=first_result.saved_post_id and scheduled_at is null and status='draft')
    or exists(select 1 from public.social_post_targets where post_id=first_result.saved_post_id) then
    raise exception 'Text script unexpectedly scheduled or targeted';
  end if;
  select * into retry_result from public.save_mcp_draft_atomic(owner_id,'smoke-1',repeat('a',64),
    'An Instagram script','Script','[]','UTC','{}','{}','{}','script',refs);
  if not retry_result.replayed or retry_result.saved_post_id <> first_result.saved_post_id then raise exception 'Retry duplicated draft'; end if;
  begin
    perform public.save_mcp_draft_atomic(owner_id,'smoke-1',repeat('b',64),'Changed','Script','[]','UTC','{}','{}','{}','script',refs);
    raise exception 'Conflicting retry accepted';
  exception when unique_violation then null;
  end;
  begin
    perform public.save_mcp_draft_atomic(other_id,'foreign-evidence',repeat('a',64),'Script','Script','[]','UTC','{}','{}','{}','script',refs);
    raise exception 'Foreign evidence accepted';
  exception when insufficient_privilege then null;
  end;
  if exists(select 1 from public.mcp_draft_requests where user_id=other_id) then raise exception 'Failed save left receipt'; end if;
  update public.social_posts set body='Creator edited this',status='scheduled' where id=first_result.saved_post_id;
  select * into retry_result from public.save_mcp_draft_atomic(owner_id,'smoke-1',repeat('a',64),
    'An Instagram script','Script','[]','UTC','{}','{}','{}','script',refs);
  if retry_result.post_status <> 'scheduled' or not retry_result.replayed then raise exception 'Retry overwrote current state'; end if;
  delete from public.social_posts where id=first_result.saved_post_id;
  begin
    perform public.save_mcp_draft_atomic(owner_id,'smoke-1',repeat('a',64),'An Instagram script','Script','[]','UTC','{}','{}','{}','script',refs);
    raise exception 'Deleted draft recreated';
  exception when no_data_found then null;
  end;
end;
$$;
rollback;
select 'passed; all synthetic rows rolled back' as mcp_draft_smoke;
