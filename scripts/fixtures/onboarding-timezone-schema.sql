-- Minimal activation contract for a disposable PostgreSQL database only.
create table public.profiles (
  id uuid primary key, account_timezone text, analytics_timezone text,
  username text, display_name text, bio text, avatar_url text, accent_color text,
  page_published boolean, onboarded boolean, workspace_status text, updated_at timestamptz
);
create table public.social_posting_schedules (user_id uuid primary key, timezone text);
create table public.onboarding_sessions (
  workspace_id uuid primary key, revision integer, approved_revision integer,
  applied_revision integer, brief jsonb, candidates jsonb, status text,
  step integer, thread_id uuid, updated_at timestamptz
);
create table public.blocks (
  user_id uuid, page_id uuid, type text, content jsonb,
  w integer, h integer, x integer, y integer, position integer
);
create table public.creator_brain_items (
  user_id uuid, kind text, title text, content text, provenance text,
  status text, locked boolean, source_ref text
);
create table public.creator_content_profiles (
  user_id uuid primary key, goal text, niche_keywords text[], language text,
  region text, timezone text, platform_frequencies jsonb
);
create table public.content_agent_threads (
  id uuid default gen_random_uuid(), user_id uuid, title text
);
create table public.content_agent_messages (
  thread_id uuid, user_id uuid, role text, content text, payload jsonb
);
create function public.bento_has_hosted_access(uuid) returns boolean language sql
  as 'select true';
