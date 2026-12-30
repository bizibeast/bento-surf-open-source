-- Analytics has its own pool so enabling it never enables paid DM/mention polls.
-- Opt-in: enable this policy AND X_ANALYTICS_READS_ENABLED after budget review.
-- Reserve maximum objects, with 5x expansion allowance, before each request.
-- One first import <= 501 units; one daily refresh <= 51 units (10 recent posts).
-- At the conservative $0.01/object ceiling, 5,000 units bounds reads to $50/month.
insert into public.provider_budget_policies (
  resource, enabled, daily_limit, monthly_limit,
  workspace_daily_limit, workspace_monthly_limit
) values ('x_analytics_read_units', false, 1000, 5000, 600, 3000)
on conflict (resource) do nothing;
