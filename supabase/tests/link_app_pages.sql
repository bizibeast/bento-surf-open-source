-- Run against the migrated local database. All fixtures and mutations roll back.
begin;
insert into auth.users(id, email, raw_user_meta_data) values
  ('d7000000-0000-4000-8000-000000000001', 'linkpagesowner@example.test', '{}'),
  ('d7000000-0000-4000-8000-000000000002', 'linkpagesother@example.test', '{}');
update public.profiles set plan_id = 'creator', is_pro = true
where id in ('d7000000-0000-4000-8000-000000000001', 'd7000000-0000-4000-8000-000000000002');

set local role authenticated;
select set_config('request.jwt.claim.sub', 'd7000000-0000-4000-8000-000000000001', true);
do $$
declare
  system_name text;
  page_uuid uuid;
  changed integer;
begin
  foreach system_name in array array['calendar','store','insights','newsletter','courses','priority_dm','community'] loop
    insert into public.pages(user_id, name, slug, system, position)
      values (auth.uid(), system_name, '__system_' || system_name, system_name, 8)
      returning id into page_uuid;
    if not exists(select 1 from public.pages where id = page_uuid and visibility_source = 'auto') then
      raise exception 'legacy automatic visibility default lost';
    end if;
    insert into public.page_system_item_layouts(page_id, item_key, x, y, w, h, position)
      values(page_uuid, 'product:fixture', 2, 3, 2, 2, 0);
    update public.pages set is_visible = false, visibility_source = 'manual' where id = page_uuid;
    -- This is the same conditional write as the automatic setter, including a concurrent insert retry.
    update public.pages set is_visible = true where id = page_uuid and visibility_source = 'auto';
    get diagnostics changed = row_count;
    if changed <> 0 then raise exception 'automatic update replaced manual choice'; end if;
    update public.pages set is_visible = true, visibility_source = 'manual' where id = page_uuid;
    if not exists(select 1 from public.pages where id = page_uuid and position = 8 and is_visible) or
       not exists(select 1 from public.page_system_item_layouts where page_id = page_uuid and x = 2 and y = 3) then
      raise exception 'hide/re-add lost UUID, order or layout';
    end if;
  end loop;
  -- Existing ordinary custom pages may share public app slugs with canonical system rows.
  insert into public.pages(user_id, name, slug) values(auth.uid(), 'Legacy courses', 'courses');
  begin
    insert into public.pages(user_id, name, slug, system) values(auth.uid(), 'Unknown', '__system_unknown', 'unknown');
    raise exception 'unknown app system accepted';
  exception when check_violation then null; end;
  begin
    update public.pages set visibility_source = 'unknown' where user_id = auth.uid();
    raise exception 'unknown visibility source accepted';
  exception when check_violation then null; end;
end $$;

select set_config('request.jwt.claim.sub', 'd7000000-0000-4000-8000-000000000002', true);
do $$
declare changed integer;
begin
  if exists(select 1 from public.pages where user_id = 'd7000000-0000-4000-8000-000000000001') then
    raise exception 'foreign owner can read app page state';
  end if;
  update public.pages set visibility_source = 'manual', is_visible = false
    where user_id = 'd7000000-0000-4000-8000-000000000001';
  get diagnostics changed = row_count;
  if changed <> 0 then raise exception 'foreign owner changed app visibility'; end if;
end $$;
reset role;
rollback;
