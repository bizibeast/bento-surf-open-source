"""Verify atomic MCP drafts in disposable PostgreSQL; no hosted data or provider calls."""
import concurrent.futures
import json
from pathlib import Path
import subprocess
import sys
import time
import uuid

root = Path(__file__).resolve().parent.parent
name = 'bento-mcp-drafts-' + uuid.uuid4().hex[:10]
owner = '11111111-1111-4111-8111-111111111111'
other = '22222222-2222-4222-8222-222222222222'
connection = '33333333-3333-4333-8333-333333333333'
evidence = '44444444-4444-4444-8444-444444444444'

def sql(query):
    return subprocess.check_output(['docker', 'exec', '-i', name, 'psql', '-h', '127.0.0.1', '-U', 'postgres', '-At', '-v', 'ON_ERROR_STOP=1'], input=query, text=True, stderr=subprocess.PIPE).strip()

def save(key='retry', user=owner, digest='a', connections='{}', refs=None, media=None):
    refs = refs or '{"brainDocumentIds":[],"brainSourceIds":[],"analyticsPostIds":[]}'
    return f"select * from public.save_mcp_draft_atomic('{user}','{key}','{digest * 64}','Script','Title','{json.dumps(media or [])}','UTC','{connections}','{{}}','{{}}','script','{refs}');"

def rejected(query, message):
    try:
        sql(query)
    except subprocess.CalledProcessError as error:
        assert message in error.stderr, error.stderr
    else:
        raise AssertionError('Expected rejection: ' + message)

try:
    subprocess.run(['docker', 'run', '-d', '--name', name, '-e', 'POSTGRES_PASSWORD=local-test-only', 'postgres:17'], check=True, stdout=subprocess.DEVNULL)
    for attempt in range(100):
        # The image's temporary init server accepts Unix sockets before restarting.
        # Only the final server listens on TCP; wait for that before creating fixtures.
        if subprocess.run(['docker', 'exec', name, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres'], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL).returncode == 0:
            break
        time.sleep(0.2)
    else:
        raise RuntimeError('Disposable PostgreSQL did not start within 20 seconds')
    sql('''create role anon; create role authenticated; create role service_role bypassrls;
create table profiles(id uuid primary key);
create table social_connections(id uuid primary key, user_id uuid, provider text, status text);
create table social_posts(id uuid primary key default gen_random_uuid(), user_id uuid, body text check(length(body)<=25000), title text, media jsonb, scheduled_at timestamptz, timezone text, status text);
create table social_post_targets(id uuid primary key default gen_random_uuid(), post_id uuid references social_posts on delete cascade, connection_id uuid, provider text, provider_settings jsonb, next_attempt_at timestamptz, status text, unique(post_id,connection_id));
create table creator_brain_items(id uuid primary key, user_id uuid, updated_at timestamptz default now());
create table content_source_records(id uuid primary key, user_id uuid, updated_at timestamptz default now(), deleted_at timestamptz);
create table social_content_insights(id uuid primary key, user_id uuid, fetched_at timestamptz default now());
grant all on all tables in schema public to service_role;
''')
    sql((root / 'supabase/migrations/20261214090000_mcp_creator_drafts.sql').read_text())
    sql((root / 'supabase/migrations/20261217070000_mcp_draft_media_limit.sql').read_text())
    sql(f"insert into profiles values ('{owner}'),('{other}'); insert into social_connections values ('{connection}','{owner}','instagram','expired'); insert into creator_brain_items(id,user_id) values ('{evidence}','{owner}');")
    with concurrent.futures.ThreadPoolExecutor(max_workers=12) as pool:
        results = list(pool.map(lambda _: sql('set role service_role; ' + save()).splitlines()[-1], range(24)))
    assert len({r.split('|')[0] for r in results}) == 1, results
    assert sum(r.endswith('|f') for r in results) == 1, results
    assert sql('select count(*) from social_posts') == '1'
    post = results[0].split('|')[0]
    rejected(save(digest='b'), 'different content')
    # A retry preserves edits and returns the current status instead of restoring a draft.
    sql(f"update social_posts set status='scheduled',body='Edited' where id='{post}'")
    assert sql(save()).endswith('|scheduled|t')
    assert sql(f"select body from social_posts where id='{post}'") == 'Edited'
    assert sql(save(user=other)).endswith('|draft|f')
    rejected(save(key='foreign-target', user=other, connections='{'+connection+'}'), 'Destination unavailable')
    refs = '{"brainDocumentIds":["'+evidence+'"],"brainSourceIds":[],"analyticsPostIds":[]}'
    rejected(save(key='foreign-evidence', user=other, refs=refs), 'Evidence unavailable')
    assert sql("select count(*) from mcp_draft_requests where request_id in ('foreign-target','foreign-evidence')") == '0'
    assert sql(save(key='script-with-evidence',connections='{'+connection+'}',refs=refs)).endswith('|draft|f')
    assert sql("select count(*) from social_post_targets where status='pending' and next_attempt_at is null") == '1'
    assert sql("select count(*) from social_posts where status='draft' and scheduled_at is null") == '2'
    assert sql("select evidence->'brainDocuments'->0->>'updatedAt' is not null from mcp_draft_requests where request_id='script-with-evidence'") == 't'
    sql(f"delete from social_posts where id='{post}'")
    rejected(save(), 'Original draft deleted')
    photos = [{"key": f"users/{owner}/image/{i}.jpg", "name": f"{i}.jpg"} for i in range(35)]
    for count in [10, 20, 35]:
        result = sql('set role service_role; ' + save(key=f'carousel-{count}', media=photos[:count])).splitlines()[-1]
        carousel = result.split('|')[0]
        assert result.endswith('|draft|f')
        stored = json.loads(sql(f"select media from social_posts where id='{carousel}'"))
        assert stored == photos[:count], stored
        assert sql(save(key=f'carousel-{count}', media=photos[:count])).endswith('|draft|t')
    rejected(save(key='too-many-photos', media=photos + [photos[0]]), 'Invalid draft input')
    assert sql("select count(*) from mcp_draft_requests where request_id='too-many-photos'") == '0'
    signature = 'public.save_mcp_draft_atomic(uuid,text,text,text,text,jsonb,text,uuid[],jsonb,jsonb,text,jsonb)'
    for role in ['anon', 'authenticated']:
        assert sql(f"select has_function_privilege('{role}','{signature}','execute') or has_table_privilege('{role}','public.mcp_draft_requests','select')") == 'f'
    assert sql(f"select has_function_privilege('service_role','{signature}','execute')") == 't'
    print('PASS: 24 concurrent retries create one draft; conflict, edited/deleted replay, workspace isolation, atomic rollback, evidence timestamps, expired-account scripts, no scheduled targets, service-only access, ordered 10/20/35-photo drafts and 36-photo rejection.')
except subprocess.CalledProcessError as error:
    if error.stderr:
        print(error.stderr, file=sys.stderr)
    raise
finally:
    subprocess.run(['docker', 'rm', '-f', name], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
