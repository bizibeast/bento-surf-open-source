begin;
insert into auth.users(id) values ('b1000000-0000-4000-8000-000000000001');
insert into public.profiles(id) values ('b2000000-0000-4000-8000-000000000001');
insert into public.mcp_publishing_permissions(workspace_id, updated_by)
values ('b2000000-0000-4000-8000-000000000001', 'b1000000-0000-4000-8000-000000000001');
do $$begin
  if (select mode from public.mcp_publishing_permissions where workspace_id='b2000000-0000-4000-8000-000000000001') <> 'ask' then
    raise exception 'Publishing consent default must be ask';
  end if;
  if not (select relrowsecurity from pg_class where oid='public.mcp_publishing_permissions'::regclass) then
    raise exception 'Publishing consent RLS is disabled';
  end if;
  if has_table_privilege('anon', 'public.mcp_publishing_permissions', 'SELECT,INSERT,UPDATE,DELETE')
     or has_table_privilege('authenticated', 'public.mcp_publishing_permissions', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'Untrusted role can access publishing consent';
  end if;
  if not has_table_privilege('service_role', 'public.mcp_publishing_permissions', 'SELECT,INSERT,UPDATE,DELETE') then
    raise exception 'Server cannot manage publishing consent';
  end if;
  begin
    update public.mcp_publishing_permissions set mode='anything' where workspace_id='b2000000-0000-4000-8000-000000000001';
    raise exception 'Invalid publishing mode accepted';
  exception when check_violation then null;
  end;
end $$;
update public.mcp_publishing_permissions set mode='always_allow' where workspace_id='b2000000-0000-4000-8000-000000000001';
update public.mcp_publishing_permissions set mode='ask' where workspace_id='b2000000-0000-4000-8000-000000000001';
delete from public.profiles where id='b2000000-0000-4000-8000-000000000001';
do $$begin
  if exists (select 1 from public.mcp_publishing_permissions where workspace_id='b2000000-0000-4000-8000-000000000001') then
    raise exception 'Deleted workspace retains publishing consent';
  end if;
end $$;
rollback;
