-- Planning metadata stays with the creator's private Brain idea. Existing rows
-- receive an empty plan; no publishing state or entitlement is changed.
begin;
alter table public.creator_brain_items
  add column if not exists planner jsonb not null default '{}'::jsonb;
alter table public.creator_brain_items
  add constraint creator_brain_items_planner_object
  check (jsonb_typeof(planner) = 'object' and octet_length(planner::text) <= 100000);
comment on column public.creator_brain_items.planner is
  'Creator planning and research metadata. Planned dates do not schedule publication.';
commit;
