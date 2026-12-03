"""Run against a disposable local database with the likes migration applied.

Usage: SUPABASE_DB_CONTAINER=<local-container> python3 supabase/tests/community_update_likes_comment_race.py DATABASE
Requires an explicit local Supabase Docker container; no hosted access or email.
Two transactions overlap deliberately: the comment holds the parent first, the
like waits on that parent, and the comment then checks its grant foreign key.
"""

import os
import subprocess
import sys
import time
import uuid


DATABASE = sys.argv[1] if len(sys.argv) > 1 else "bento_community_likes_test"
CONTAINER = os.environ.get("SUPABASE_DB_CONTAINER", "").strip()
if not CONTAINER:
    raise SystemExit("Set SUPABASE_DB_CONTAINER to your disposable local Supabase Postgres container.")
COMMAND = ["docker", "exec", "-i", CONTAINER, "psql", "-X", "-U", "postgres",
           "-d", DATABASE, "-v", "ON_ERROR_STOP=1", "-Atq"]


def query(statement):
    result = subprocess.run(COMMAND, input=statement, text=True, capture_output=True, timeout=20)
    if result.returncode:
        raise RuntimeError(result.stderr)
    return result.stdout.strip()


def wait_for(statement):
    deadline = time.monotonic() + 10
    while time.monotonic() < deadline:
        if query(statement) == "t":
            return
        time.sleep(0.02)
    raise AssertionError("The expected transaction lock was not reached")


def send(process, statement, close=False):
    process.stdin.write(statement + "\n")
    process.stdin.flush()
    if close:
        process.stdin.close()
        process.stdin = None


owner, product, post, grant = [str(uuid.uuid4()) for _ in range(4)]
email = f"like-comment-{grant}@example.com"
proof = uuid.uuid4().hex + uuid.uuid4().hex
marker = uuid.uuid4().int % 2_000_000_000
application = "like-comment-" + uuid.uuid4().hex
processes = []

try:
    query(f"""
      insert into auth.users(id,email) values('{owner}','{owner}@example.com');
      insert into public.commerce_products(id,creator_id,kind,status,slug,public_slug,title,
        description,pricing_type,price_amount,currency,settings)
        values('{product}','{owner}','paid_community','published','{product}','{product}',
          'Like comment overlap','Members only','free',0,'usd','{{}}');
      insert into public.commerce_community_posts(id,product_id,creator_id,channel_id,author_kind,author_name,body)
        select '{post}','{product}','{owner}',channel.id,'creator','Owner','Overlap update'
        from public.commerce_community_channels channel where channel.product_id='{product}' limit 1;
      insert into public.commerce_access_grants(id,product_id,creator_id,buyer_email,token_hash,source)
        values('{grant}','{product}','{owner}','{email}','{uuid.uuid4().hex + uuid.uuid4().hex}','manual');
      insert into public.commerce_community_member_sessions(grant_id,email_normalized,token_hash,expires_at)
        values('{grant}','{email}','{proof}',now()+interval '30 days');
    """)

    comment = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                               stderr=subprocess.PIPE, text=True)
    processes.append(comment)
    send(comment, f"""
      begin;
      select id from public.commerce_community_posts where id='{post}' for share;
      select pg_advisory_xact_lock({marker});
    """)
    wait_for(f"select exists(select 1 from pg_locks where locktype='advisory' and objid={marker});")

    like = subprocess.Popen(COMMAND, stdin=subprocess.PIPE, stdout=subprocess.PIPE,
                            stderr=subprocess.PIPE, text=True)
    processes.append(like)
    send(like, f"""
      set application_name='{application}';
      select public.set_commerce_community_post_like('{grant}','{email}','{proof}','{post}',true);
    """, close=True)
    wait_for(f"select exists(select 1 from pg_stat_activity where application_name='{application}' and wait_event_type='Lock');")

    send(comment, f"""
      insert into public.commerce_community_comments(post_id,product_id,creator_id,access_grant_id,author_kind,author_name,body)
        values('{post}','{product}','{owner}','{grant}','member','Member','Comment overlap regression fixture');
      commit;
    """, close=True)
    comment_output, comment_error = comment.communicate(timeout=15)
    like_output, like_error = like.communicate(timeout=15)
    if comment.returncode or like.returncode:
        raise AssertionError("Overlapping comment and like must both succeed:\n" + comment_error + like_error)
    if query(f"select count(*) from public.commerce_community_comments where post_id='{post}';") != "1":
        raise AssertionError("The overlapping comment was lost")
    if query(f"select count(*) from public.commerce_community_post_likes where post_id='{post}';") != "1":
        raise AssertionError("The overlapping like was lost")
    print("PASS: comment holds parent SHARE, like waits on parent, then comment INSERT and like both commit without deadlock.")
finally:
    for process in processes:
        if process.poll() is None:
            process.kill()
            process.communicate(timeout=5)
    query(f"""
      delete from public.commerce_community_posts where product_id='{product}';
      delete from public.commerce_access_grants where product_id='{product}';
      delete from public.commerce_products where id='{product}';
      delete from auth.users where id='{owner}';
    """)
