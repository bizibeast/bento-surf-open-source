-- External assistants supply finished content. These writes never enqueue publishing.
create table public.mcp_draft_requests (
  user_id uuid not null references public.profiles(id) on delete cascade,
  request_id text not null check (char_length(request_id) between 1 and 128),
  request_hash text not null check (request_hash ~ '^[0-9a-f]{64}$'),
  post_id uuid references public.social_posts(id) on delete set null,
  content_kind text not null check (content_kind in ('post', 'script')),
  evidence jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  primary key (user_id, request_id)
);
alter table public.mcp_draft_requests enable row level security;
revoke all on public.mcp_draft_requests from public, anon, authenticated;
grant select, insert, update, delete on public.mcp_draft_requests to service_role;
create index mcp_draft_requests_post_id_idx on public.mcp_draft_requests(post_id);

create function public.save_mcp_draft_atomic(
  p_user_id uuid, p_request_id text, p_request_hash text,
  p_body text, p_title text, p_media jsonb, p_timezone text,
  p_connection_ids uuid[], p_provider_settings jsonb, p_connection_overrides jsonb,
  p_content_kind text, p_evidence jsonb
)
returns table(saved_post_id uuid, post_status text, replayed boolean)
language plpgsql security invoker set search_path = public, pg_temp
as $$
declare
  receipt public.mcp_draft_requests;
  draft_id uuid;
  current_status text;
  evidence_snapshot jsonb;
begin
  if p_user_id is null or p_body is null or char_length(p_body) > 25000
    or char_length(coalesce(p_title, '')) > 300
    or jsonb_typeof(p_media) is distinct from 'array' or jsonb_array_length(p_media) > 10
    or cardinality(p_connection_ids) > 20
    or jsonb_typeof(p_provider_settings) is distinct from 'object'
    or jsonb_typeof(p_connection_overrides) is distinct from 'object'
    or jsonb_typeof(p_evidence) is distinct from 'object'
    or not exists(select 1 from pg_timezone_names where name = p_timezone) then
    raise exception 'Invalid draft input.' using errcode = '22023';
  end if;

  -- A conflicting insert waits for the first transaction, including its saved post.
  insert into public.mcp_draft_requests(user_id, request_id, request_hash, content_kind)
  values(p_user_id, p_request_id, p_request_hash, p_content_kind)
  on conflict (user_id, request_id) do nothing returning * into receipt;
  if not found then
    select * into receipt from public.mcp_draft_requests
      where user_id = p_user_id and request_id = p_request_id for update;
    if receipt.request_hash <> p_request_hash then
      raise exception 'Request ID already used for different content.' using errcode = '23505';
    end if;
    select status into current_status from public.social_posts
      where id = receipt.post_id and user_id = p_user_id;
    if not found then raise exception 'Original draft deleted.' using errcode = 'P0002'; end if;
    return query select receipt.post_id, current_status, true;
    return;
  end if;

  -- Drafts do not require active tokens. Ownership and supported platforms still apply.
  if exists(select 1 from unnest(p_connection_ids) selected(id)
    left join public.social_connections c on c.id = selected.id and c.user_id = p_user_id
    where c.id is null or c.provider not in ('instagram','facebook','threads','tiktok','linkedin','twitter','youtube')) then
    raise exception 'Destination unavailable.' using errcode = '42501';
  end if;
  if jsonb_typeof(p_evidence->'brainDocumentIds') is distinct from 'array'
    or jsonb_typeof(p_evidence->'brainSourceIds') is distinct from 'array'
    or jsonb_typeof(p_evidence->'analyticsPostIds') is distinct from 'array'
    or jsonb_array_length(p_evidence->'brainDocumentIds') > 20
    or jsonb_array_length(p_evidence->'brainSourceIds') > 20
    or jsonb_array_length(p_evidence->'analyticsPostIds') > 25 then
    raise exception 'Invalid draft evidence.' using errcode = '22023';
  end if;
  if exists(select 1 from jsonb_array_elements_text(p_evidence->'brainDocumentIds') ref(id)
      where not exists(select 1 from public.creator_brain_items b where b.id = ref.id::uuid and b.user_id = p_user_id))
    or exists(select 1 from jsonb_array_elements_text(p_evidence->'brainSourceIds') ref(id)
      where not exists(select 1 from public.content_source_records b where b.id = ref.id::uuid and b.user_id = p_user_id and b.deleted_at is null))
    or exists(select 1 from jsonb_array_elements_text(p_evidence->'analyticsPostIds') ref(id)
      where not exists(select 1 from public.social_content_insights b where b.id = ref.id::uuid and b.user_id = p_user_id)) then
    raise exception 'Evidence unavailable.' using errcode = '42501';
  end if;
  select jsonb_build_object(
    'brainDocuments', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'updatedAt', b.updated_at))
      from public.creator_brain_items b where b.user_id = p_user_id and b.id in
      (select value::uuid from jsonb_array_elements_text(p_evidence->'brainDocumentIds'))), '[]'::jsonb),
    'brainSources', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'updatedAt', b.updated_at))
      from public.content_source_records b where b.user_id = p_user_id and b.id in
      (select value::uuid from jsonb_array_elements_text(p_evidence->'brainSourceIds'))), '[]'::jsonb),
    'analyticsPosts', coalesce((select jsonb_agg(jsonb_build_object('id', b.id, 'fetchedAt', b.fetched_at))
      from public.social_content_insights b where b.user_id = p_user_id and b.id in
      (select value::uuid from jsonb_array_elements_text(p_evidence->'analyticsPostIds'))), '[]'::jsonb)
  ) into evidence_snapshot;

  insert into public.social_posts(user_id, body, title, media, scheduled_at, timezone, status)
    values(p_user_id, p_body, nullif(p_title, ''), p_media, null, p_timezone, 'draft') returning id into draft_id;
  insert into public.social_post_targets(post_id, connection_id, provider, provider_settings, next_attempt_at, status)
    select draft_id, c.id, c.provider,
      coalesce(p_provider_settings->c.provider, '{}'::jsonb) || coalesce(p_connection_overrides->c.id::text, '{}'::jsonb),
      null, 'pending'
    from public.social_connections c where c.user_id = p_user_id and c.id = any(p_connection_ids);
  update public.mcp_draft_requests set post_id = draft_id, evidence = evidence_snapshot
    where user_id = p_user_id and request_id = p_request_id;
  return query select draft_id, 'draft'::text, false;
end;
$$;
revoke all on function public.save_mcp_draft_atomic(uuid,text,text,text,text,jsonb,text,uuid[],jsonb,jsonb,text,jsonb) from public, anon, authenticated;
grant execute on function public.save_mcp_draft_atomic(uuid,text,text,text,text,jsonb,text,uuid[],jsonb,jsonb,text,jsonb) to service_role;
