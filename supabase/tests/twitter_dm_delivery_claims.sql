-- Run in a transaction and roll back. No provider calls or customer records.
do $$
declare
  event_key text := 'bento-claim-regression-' || gen_random_uuid();
  first_id uuid;
  second_id uuid;
  claimed record;
  terminal_status text;
begin
  if has_function_privilege('anon', 'public.claim_twitter_dm_event(text,text,text,text,text,text,timestamptz)', 'execute')
     or has_function_privilege('authenticated', 'public.claim_twitter_dm_event(text,text,text,text,text,text,timestamptz)', 'execute') then
    raise exception 'Public roles can claim X events';
  end if;
  select * into claimed from public.claim_twitter_dm_event(event_key, 'test-owner-one', 'mention', 'test-post');
  if not claimed.should_process then raise exception 'Initial event was not claimed'; end if;
  first_id := claimed.event_id;
  select * into claimed from public.claim_twitter_dm_event(event_key, 'test-owner-one', 'mention', 'test-post');
  if claimed.should_process then raise exception 'Processing event was reclaimed'; end if;
  select * into claimed from public.claim_twitter_dm_event(event_key, 'test-owner-two', 'mention', 'test-post');
  second_id := claimed.event_id;
  if not claimed.should_process or second_id = first_id then raise exception 'Account deduplication collided'; end if;

  update public.twitter_dm_events set status='failed', processed_at=null where id=first_id;
  select * into claimed from public.claim_twitter_dm_event(event_key, 'test-owner-one', 'mention', 'test-post');
  if not claimed.should_process then raise exception 'Transient failure was not retryable'; end if;

  foreach terminal_status in array array['sent', 'ignored', 'failed'] loop
    update public.twitter_dm_events set status=terminal_status, processed_at=now() where id=first_id;
    select * into claimed from public.claim_twitter_dm_event(event_key, 'test-owner-one', 'mention', 'test-post');
    if claimed.should_process then raise exception 'Terminal event % was reclaimed', terminal_status; end if;
  end loop;
  update public.twitter_dm_events set status='failed', processed_at=null, attempt_count=5 where id=first_id;
  select * into claimed from public.claim_twitter_dm_event(event_key, 'test-owner-one', 'mention', 'test-post');
  if claimed.should_process then raise exception 'Provider retry cap was bypassed'; end if;
end;
$$;
