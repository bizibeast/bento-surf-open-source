begin;

alter table public.pages
  add column visibility_source text not null default 'auto',
  add constraint pages_visibility_source_check check (visibility_source in ('auto', 'manual'));

alter table public.pages
  drop constraint pages_system_check,
  add constraint pages_system_check check (
    system is null or system in ('calendar', 'store', 'insights', 'newsletter', 'courses', 'priority_dm', 'community')
  );

comment on column public.pages.visibility_source is
  'Manual Link/settings visibility choices take precedence over automatic app discovery.';

notify pgrst, 'reload schema';
commit;
