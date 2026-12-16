-- Supabase default table privileges include writes and TRUNCATE. Keep reads behind
-- owner RLS and all mutation paths behind the service-role API/revision RPCs.
revoke all on public.creative_projects, public.creative_styles from public, anon, authenticated;
grant select on public.creative_projects, public.creative_styles to authenticated;
grant all on public.creative_projects, public.creative_styles to service_role;
