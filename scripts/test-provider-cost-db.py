"""Run budget SQL and concurrency checks in a disposable local PostgreSQL container.
Requires Docker and Python 3. Never uses a hosted database or application credentials.
"""
import concurrent.futures
from pathlib import Path
import subprocess
import time
import uuid
import sys

root = Path(__file__).resolve().parent.parent
name = 'bento-cost-test-' + uuid.uuid4().hex[:10]

def sql(query):
    return subprocess.check_output(['docker', 'exec', '-i', name, 'psql', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], input=query, text=True)

try:
    subprocess.run(['docker', 'run', '-d', '--name', name, '-e', 'POSTGRES_PASSWORD=local-test-only', 'postgres:17'], check=True, stdout=subprocess.DEVNULL)
    for attempt in range(100):
        if subprocess.run(['docker', 'exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            break
        time.sleep(0.2)
    sql('''create role anon; create role authenticated; create role service_role;
create table public.creator_content_index_jobs(user_id uuid primary key,status text,lease_id uuid,lease_expires_at timestamptz,attempts integer,next_attempt_at timestamptz);
create table public.social_analytics_snapshots(user_id uuid,refresh_job_id uuid,refresh_started_at timestamptz);
create table public.social_mention_search_cache(expires_at timestamptz);
create table public.social_preview_attempts(created_at timestamptz);
create table public.content_agent_threads(id uuid primary key);
create table public.content_agent_messages(id uuid primary key,thread_id uuid,payload jsonb);
create table public.creator_content_media(user_id uuid,lease_expires_at timestamptz);
''')
    sql((root / 'supabase/migrations/20261015210000_provider_cost_guardrails.sql').read_text())
    sql((root / 'supabase/migrations/20261207143000_x_analytics_read_budget.sql').read_text())
    sql('''begin;
do $$begin
 if public.reserve_provider_usage('x_analytics_read_units',1,null) then raise exception 'X analytics enabled without approval'; end if;
end $$;
update public.provider_budget_policies set enabled=true where resource='x_analytics_read_units';
do $$begin
 if not public.reserve_provider_usage('x_analytics_read_units',1,'11111111-1111-4111-8111-111111111111') then raise exception 'X profile denied'; end if;
 for page in 1..4 loop
   if not public.reserve_provider_usage('x_analytics_read_units',125,'11111111-1111-4111-8111-111111111111') then raise exception 'bounded X initial import denied'; end if;
 end loop;
 if public.reserve_provider_usage('x_analytics_read_units',125,'11111111-1111-4111-8111-111111111111') then raise exception 'X workspace overrun'; end if;
 if public.reserve_provider_usage('x_read_units',1,null) then raise exception 'X general reads accidentally enabled'; end if;
end $$;
rollback;
''')
    sql('''begin;
update public.provider_budget_policies set daily_limit=10,monthly_limit=12,workspace_daily_limit=4,workspace_monthly_limit=5 where resource='apimart_images';
do $$begin
 if public.reserve_provider_usage('missing',1,null) then raise exception 'missing policy allowed'; end if;
 if public.reserve_provider_usage('apimart_images',0,null) then raise exception 'zero allowed'; end if;
 if public.reserve_provider_usage('x_read_units',1,null) then raise exception 'disabled allowed'; end if;
 if not public.reserve_provider_usage('apimart_images',4,'11111111-1111-4111-8111-111111111111') then raise exception 'first reservation denied'; end if;
 if public.reserve_provider_usage('apimart_images',1,'11111111-1111-4111-8111-111111111111') then raise exception 'workspace overrun'; end if;
 if not public.reserve_provider_usage('apimart_images',4,'22222222-2222-4222-8222-222222222222') then raise exception 'second workspace denied'; end if;
 if public.reserve_provider_usage('apimart_images',3,null) then raise exception 'global overrun'; end if;
 if not public.reserve_provider_usage('apimart_images',2,null) then raise exception 'global boundary denied'; end if;
 if (select units from public.provider_budget_usage where resource='apimart_images' and scope='global' and period_kind='day')<>10 then raise exception 'rejection mutated counters'; end if;
 if has_function_privilege('anon','public.reserve_provider_usage(text,bigint,uuid)','execute') or has_function_privilege('authenticated','public.reserve_provider_usage(text,bigint,uuid)','execute') then raise exception 'untrusted role allowed'; end if;
 if not has_function_privilege('service_role','public.reserve_provider_usage(text,bigint,uuid)','execute') then raise exception 'service role denied'; end if;
end $$;
insert into content_agent_threads(id) values ('11111111-1111-4111-8111-111111111111');
insert into content_agent_messages values ('22222222-2222-4222-8222-222222222222','11111111-1111-4111-8111-111111111111','{}');
update content_agent_messages set payload='{"updated":true}';
delete from content_agent_messages;
do $$begin
 if (select content_revision from content_agent_threads limit 1)<>3 then raise exception 'chat revision lost'; end if;
end $$;
select public.cleanup_provider_cost_data();
rollback;
update public.provider_budget_policies set daily_limit=10,monthly_limit=10,workspace_daily_limit=10,workspace_monthly_limit=10 where resource='apimart_images';
''')
    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(lambda _: sql("select public.reserve_provider_usage('apimart_images',1,null)").strip(), range(50)))
    assert results.count('t') == 10 and results.count('f') == 40, results
    sql("update public.provider_budget_policies set enabled=true,daily_limit=10,monthly_limit=10,workspace_daily_limit=10,workspace_monthly_limit=10 where resource='x_analytics_read_units'")
    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
        results = list(pool.map(lambda _: sql("select public.reserve_provider_usage('x_analytics_read_units',1,'11111111-1111-4111-8111-111111111111')").strip(), range(50)))
    assert results.count('t') == 10 and results.count('f') == 40, results
    print('PASS: X analytics opt-in, bounded initial import, workspace cap, isolated general reads, and 50 concurrent analytics reservations (10 accepted, 40 blocked).')
    sql((root / 'supabase/migrations/20261201091500_discover_free_search_budget.sql').read_text())
    def reserve_search(workspace):
        return sql(f"select public.reserve_provider_usage('discover_search_credits',1,'{workspace}')").strip()
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        same_workspace = list(pool.map(reserve_search, [uuid.uuid4()] * 12))
        other_workspaces = list(pool.map(reserve_search, [uuid.uuid4() for _ in range(35)]))
    assert same_workspace.count('t') == 5 and other_workspaces.count('t') == 25
    print('PASS: fail-closed policies, workspace/global boundaries, access grants, chat revisions, cleanup, and 50 concurrent reservations (10 accepted, 40 blocked).')

    sql("""create schema auth;
create schema private;
create function auth.role() returns text language sql as $$ select current_user::text $$;
create table auth.users(id uuid primary key);
create table public.profiles(
  id uuid primary key, workspace_status text, billing_lifecycle jsonb,
  plan_id text, is_pro boolean, trial_ends_at timestamptz, onboarded boolean,
  billing_catalog text constraint profiles_billing_catalog_check check (billing_catalog in ('legacy', '2026-10'))
);
create table public.subscriptions(
  user_id uuid primary key, plan_id text, status text, trial_ends_at timestamptz,
  product_id text, billing_interval text, current_period_end timestamptz,
  dodo_subscription_id text,
  billing_catalog text constraint subscriptions_billing_catalog_check check (billing_catalog in ('legacy', '2026-10'))
);
create table public.workspace_memberships(auth_user_id uuid, workspace_id uuid, role text, status text);
create table public.bento_instance_settings(edition text);
create table public.payments(
  subscription_id text, product_id text, payment_id text, status text,
  total_amount int, occurred_at timestamptz, refund_status text, currency text,
  settlement_currency text, settlement_amount int, tax int
);
create table public.refunds(payment_id text, amount int, status text, currency text);
""")
    sql((root / 'supabase/migrations/20261022025448_reconcile_ai_provider_usage.sql').read_text())
    sql((root / 'supabase/migrations/20261207150000_mcp_publishing_permissions.sql').read_text())
    sql((root / 'supabase/tests/mcp_publishing_permissions.sql').read_text())
    print('PASS: MCP publishing consent defaults to ask, validates mode, is private to service_role, and follows workspace deletion.')
    sql((root / 'supabase/migrations/20261007152000_retention_checkout_hold.sql').read_text())
    sql((root / 'supabase/migrations/20261115071441_bento_v2_managed_billing.sql').read_text())
    owner = 'a1000000-0000-4000-8000-000000000001'
    workspaces = ['a2000000-0000-4000-8000-000000000001', 'a2000000-0000-4000-8000-000000000002']
    sql(f"""insert into auth.users values ('{owner}');
insert into public.profiles(id, workspace_status) values ('{workspaces[0]}','active'), ('{workspaces[1]}','active');
insert into public.workspace_memberships values
  ('{owner}', '{workspaces[0]}','owner','active'), ('{owner}', '{workspaces[1]}','owner','active');
insert into public.bento_instance_settings values ('hosted');
insert into public.subscriptions values
  ('{workspaces[0]}','creator_plus','active',null,'managed-fixture','Month',now() + interval '20 days','sub-a','2026-11-managed'),
  ('{workspaces[1]}','creator_plus','active',null,'managed-fixture','Month',now() + interval '20 days','sub-b','2026-11-managed');
insert into public.payments(subscription_id, product_id, payment_id, status, total_amount, occurred_at,
  currency, settlement_currency, settlement_amount, dodo_charge_type, billing_contract_catalog) values
  ('sub-a','managed-fixture','paid-a','succeeded',9900,now(),'USD','USD',9400,'renewal','2026-11-managed'),
  ('sub-b','managed-fixture','paid-b','succeeded',9900,now(),'USD','USD',9400,'renewal','2026-11-managed');
update public.managed_provider_spend_policy set weekly_microusd=10, monthly_microusd=20;
""")

    def reserve_managed(workspace, attempt_id):
        return sql(f"""select public.reserve_managed_provider_usage(
          '{workspace}','{owner}','managed-fixture','{attempt_id}',
          'ai_microusd',1,1,'openrouter','test-model'
        )->>'allowed'""").strip()

    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
        managed = list(pool.map(lambda n: reserve_managed(workspaces[n % 2], uuid.uuid4()), range(50)))
    assert managed.count('true') == 10 and managed.count('false') == 40, managed
    assert sql("select sum(reserved_microusd) from public.managed_provider_spend_reservations").strip() == '10'

    sql('update public.managed_provider_spend_policy set weekly_microusd=20')
    same_attempt = uuid.uuid4()
    with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
        duplicate = list(pool.map(lambda _: reserve_managed(workspaces[0], same_attempt), range(20)))
    assert duplicate.count('true') == 1 and duplicate.count('false') == 19, duplicate
    print('PASS: managed account cap held across 50 parallel requests in two workspaces, and 20 duplicate attempts produced one receipt.')

    if '--heygen-budget' in sys.argv:
        sql((root / 'supabase/migrations/20261119150313_managed_heygen_meter_provider.sql').read_text())
        sql((root / 'supabase/tests/managed_heygen_budget.sql').read_text())
        print('PASS: managed HeyGen shares global/owner caps, reconciles usage and rejects duplicate or unapproved attempts.')

    if '--reel-production' in sys.argv:
        for filename in (
            '20261115071612_external_tool_gateway.sql',
            '20261115160000_content_studio.sql',
            '20261116091500_studio_carousel_render_jobs.sql',
            '20261116100000_studio_background_reel_exports.sql',
            '20261119032310_benny_hyperframes_production.sql',
        ):
            sql((root / 'supabase/migrations' / filename).read_text())
        sql((root / 'supabase/tests/reel_production.sql').read_text())
        print('PASS: production migration, hard $25 cap, private asset grants, scoped audio references, approval checks, concurrency and idempotent render dispatch.')

    if '--managed-complimentary' in sys.argv:
        sql("create table public.complimentary_plan_grants(id uuid primary key,user_id uuid unique references public.profiles(id),plan_id text,status text,expires_at timestamptz)")
        sql((root / 'supabase/migrations/20261119180859_managed_complimentary_creator_plus.sql').read_text())
        sql((root / 'supabase/tests/managed_complimentary.sql').read_text())
        with concurrent.futures.ThreadPoolExecutor(max_workers=20) as pool:
            granted = list(pool.map(lambda n: reserve_managed(workspaces[n % 2], uuid.uuid4()), range(30)))
        assert granted.count('true') == 5 and granted.count('false') == 25, granted
        assert sql("select count(*) from public.payments").strip() == '0'
        print('PASS: explicit complimentary Creator+ funding, no fabricated payments, revocation/expiry/tier/tenant checks, settlement, all caps and 30 parallel requests (5 accepted, 25 denied).')

finally:
    subprocess.run(['docker', 'rm', '-f', name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
