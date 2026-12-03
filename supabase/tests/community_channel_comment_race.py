"""Real two-connection lock test, using synthetic fixtures in a local disposable DB.

Usage: SUPABASE_DB_CONTAINER=<local-container> python3 supabase/tests/community_channel_comment_race.py DATABASE
Requires Docker's local Supabase Postgres container; no hosted access or email.
"""
import os
import select
import subprocess
import sys
import time

DATABASE = sys.argv[1] if len(sys.argv) > 1 else "bento_community_channels_test"
CONTAINER = os.environ.get("SUPABASE_DB_CONTAINER", "").strip()
if not CONTAINER:
    raise SystemExit("Set SUPABASE_DB_CONTAINER to your disposable local Supabase Postgres container.")
OWNER = "d3150000-0000-4000-8000-000000000001"
PRODUCT = "d3150000-0000-4000-8000-000000000002"
GRANT = "d3150000-0000-4000-8000-000000000003"
POST = "d3150000-0000-4000-8000-000000000004"


def command(name):
    return ["docker", "exec", "-i", "-e", f"PGAPPNAME={name}", CONTAINER,
            "psql", "-XqAt", "-U", "postgres", "-d", DATABASE, "-v", "ON_ERROR_STOP=1"]


def query(sql):
    return subprocess.run(command("channel-race-observer"), input=sql, text=True,
                          capture_output=True, check=True).stdout.strip()


def holding(sql, name):
    process = subprocess.Popen(command(name), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, text=True)
    process.stdin.write("begin;\n" + sql + "\n\\echo LOCK_HELD\n")
    process.stdin.flush()
    if not select.select([process.stdout], [], [], 10)[0] or process.stdout.readline().strip() != "LOCK_HELD":
        process.kill()
        raise AssertionError(f"{name}: failed to acquire initial lock: {process.communicate()}")
    return process


def waiting(sql, name):
    process = subprocess.Popen(command(name), stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, text=True)
    process.stdin.write(sql)
    process.stdin.close()
    # communicate() must not try flushing the now closed stdin stream.
    process.stdin = None
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        if query(f"select exists(select 1 from pg_stat_activity where application_name='{name}' and wait_event_type='Lock');") == "t":
            return process
        if process.poll() is not None:
            output, error = process.communicate()
            raise AssertionError(f"{name}: operation did not block: {output} {error}")
        time.sleep(0.05)
    process.kill()
    raise AssertionError(f"{name}: never waited on the other transaction")


member_insert = f"""insert into public.commerce_community_comments
(post_id,product_id,creator_id,access_grant_id,author_kind,author_name,body)
values('{POST}','{PRODUCT}','{OWNER}','{GRANT}','member','Race member','Race comment');"""
processes = []
created_fixture = False
try:
    query(f"""
    begin;
    insert into auth.users(id,email) values('{OWNER}','comment-race-owner@example.test');
    insert into public.commerce_products(id,creator_id,kind,slug,public_slug,title,settings,pricing_type)
      values('{PRODUCT}','{OWNER}','membership','comment-lock-race','comment-lock-race','Lock race','{{}}','free');
    insert into public.commerce_access_grants(id,product_id,creator_id,buyer_email,token_hash,source)
      values('{GRANT}','{PRODUCT}','{OWNER}','comment-race-member@example.test',repeat('c',64),'manual');
    insert into public.commerce_community_posts(id,product_id,creator_id,author_kind,author_name,body)
      values('{POST}','{PRODUCT}','{OWNER}','creator','Race owner','Parent');
    commit;
    """)
    created_fixture = True

    # Hide starts first: INSERT waits, then sees committed hidden state and fails.
    owner = holding(f"update public.commerce_community_posts set moderation_status='hidden' where id='{POST}';", "channel-hide-first")
    processes.append(owner)
    member = waiting(member_insert, "channel-comment-second")
    processes.append(member)
    owner.communicate("commit;\n", timeout=10)
    output, error = member.communicate(timeout=10)
    assert owner.returncode == 0
    assert member.returncode != 0 and "This post is no longer available" in error, (output, error)
    assert query(f"select count(*) from public.commerce_community_comments where post_id='{POST}';") == "0"
    print("PASS: hide commits first; blocked member comment is denied")

    query(f"update public.commerce_community_posts set moderation_status='published' where id='{POST}';")
    # INSERT starts first: moderation waits for its parent SHARE lock to release.
    member = holding(member_insert, "channel-comment-first")
    processes.append(member)
    owner = waiting(f"update public.commerce_community_posts set moderation_status='hidden' where id='{POST}';", "channel-hide-second")
    processes.append(owner)
    member.communicate("commit;\n", timeout=10)
    output, error = owner.communicate(timeout=10)
    assert member.returncode == 0 and owner.returncode == 0, (output, error)
    assert query(f"select count(*) from public.commerce_community_comments where post_id='{POST}';") == "1"
    assert query(f"select moderation_status from public.commerce_community_posts where id='{POST}';") == "hidden"
    print("PASS: member comment commits first; moderation then completes")
finally:
    for process in processes:
        if process.poll() is None:
            process.kill()
            process.communicate()
    if created_fixture:
        query(f"delete from public.commerce_products where id='{PRODUCT}'; delete from auth.users where id='{OWNER}';")
