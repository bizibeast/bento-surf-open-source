-- One basic Tavily search consumes one credit. Keep the shared deployment
-- ceiling below a dedicated Researcher account's 1,000 free monthly credits.
insert into public.provider_budget_policies
  (resource, enabled, daily_limit, monthly_limit, workspace_daily_limit, workspace_monthly_limit)
values ('discover_search_credits', true, 30, 900, 5, 25)
on conflict (resource) do nothing;
