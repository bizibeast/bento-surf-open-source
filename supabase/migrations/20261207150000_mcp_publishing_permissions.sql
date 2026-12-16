create table public.mcp_publishing_permissions (
  workspace_id uuid primary key references public.profiles(id) on delete cascade,
  mode text not null default 'ask' check (mode in ('ask', 'always_allow')),
  updated_by uuid not null references auth.users(id),
  updated_at timestamptz not null default now()
);
alter table public.mcp_publishing_permissions enable row level security;
revoke all on public.mcp_publishing_permissions from public, anon, authenticated;
grant select, insert, update, delete on public.mcp_publishing_permissions to service_role;
comment on table public.mcp_publishing_permissions is
  'Owner-managed standing consent for external AI social scheduling/publishing. Missing rows require a user request. No MCP mutation exposes this table.';
