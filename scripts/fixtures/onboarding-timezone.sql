-- Execute after onboarding-timezone-schema.sql and the activation migration in
-- a disposable database. No remote calls, publishing, or billing operations.
begin;
do $$
declare c record; w uuid; first_result jsonb; repeated_result jsonb;
begin
  for c in select * from (values
    ('manual India survives stale UTC', 'Asia/Kolkata', 'Asia/Calcutta', 'Asia/Calcutta', 'UTC', 'Asia/Kolkata'),
    ('automatic India is not pinned to UTC', null, 'Asia/Calcutta', 'Asia/Calcutta', 'UTC', 'Asia/Calcutta'),
    ('posting schedule supplies missing default', null, null, 'Asia/Kolkata', 'UTC', 'Asia/Kolkata'),
    ('new workspace uses detected browser zone', null, null, null, 'Asia/Kolkata', 'Asia/Kolkata'),
    ('explicit UTC remains intentional', 'UTC', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'UTC'),
    ('UTC fallback does not become a manual override', null, null, null, 'UTC', 'UTC'),
    ('a later Settings choice wins over the stale setup', 'Europe/Paris', 'Asia/Kolkata', 'Asia/Kolkata', 'Asia/Kolkata', 'Europe/Paris')
  ) as cases(label, manual, automatic, posting, brief_zone, expected) loop
    raise notice 'Testing %', c.label;
    w := gen_random_uuid();
    insert into public.profiles(id,account_timezone,analytics_timezone) values(w,c.manual,c.automatic);
    if c.posting is not null then
      insert into public.social_posting_schedules(user_id,timezone) values(w,c.posting);
    end if;
    insert into public.onboarding_sessions(workspace_id,revision,approved_revision,status,brief,candidates)
    values(w,1,1,'prepared',jsonb_build_object('username','fixture','displayName','Fixture',
      'bio','Fixture','avatarUrl','','timezone',c.brief_zone,'style','blue',
      'publishPage',false,'links','[]'::jsonb), '{"brain":[],"drafts":[]}'::jsonb);
    first_result := public.apply_onboarding_preparation(w,1,jsonb_build_object(
      'goal','consistent_publishing','niche_keywords','[]'::jsonb,'language','en',
      'region','global','timezone',c.brief_zone,'platform_frequencies','{}'::jsonb));
    if (select account_timezone from public.profiles where id=w) is distinct from c.manual then
      raise exception '%: manual preference was overwritten',c.label;
    end if;
    if (select analytics_timezone from public.profiles where id=w) is distinct from c.expected then
      raise exception '%: wrong automatic timezone',c.label;
    end if;
    if (select timezone from public.creator_content_profiles where user_id=w) is distinct from c.expected then
      raise exception '%: wrong content profile timezone',c.label;
    end if;
    if (select timezone from public.social_posting_schedules where user_id=w) is distinct from c.posting then
      raise exception '%: posting schedule changed',c.label;
    end if;
    repeated_result := public.apply_onboarding_preparation(w,1,'{}');
    if first_result <> repeated_result or (select count(*) from public.content_agent_threads where user_id=w) <> 1 then
      raise exception '%: repeat activation was not idempotent',c.label;
    end if;
  end loop;
  if has_function_privilege('authenticated','public.apply_onboarding_preparation(uuid,integer,jsonb)','execute')
    or has_function_privilege('anon','public.apply_onboarding_preparation(uuid,integer,jsonb)','execute')
    or not has_function_privilege('service_role','public.apply_onboarding_preparation(uuid,integer,jsonb)','execute') then
    raise exception 'Activation function permissions changed';
  end if;
end; $$;
rollback;
