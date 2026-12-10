-- Theme Pulse on your own PC: scheduled jobs pointed at the local backend.
-- Run by Start-ThemePulse.ps1 after every start (safe to run again and again).
-- The Lovable-era jobs called the old cloud project at fixed times; here one "tick" every 5 minutes
-- works through the nightly list in order, so a night the PC was off is caught up the next time it's on.

CREATE TABLE IF NOT EXISTS public.local_settings (key text PRIMARY KEY, value text NOT NULL);
REVOKE ALL ON public.local_settings FROM anon, authenticated;

CREATE TABLE IF NOT EXISTS public.local_runs (step text PRIMARY KEY, last_done timestamptz NOT NULL, note text);
REVOKE ALL ON public.local_runs FROM anon, authenticated;

-- Call one backend function (asynchronously, through pg_net) with the local key.
CREATE OR REPLACE FUNCTION public.local_call(fn text, body jsonb DEFAULT '{}'::jsonb)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE base text; k text;
BEGIN
  SELECT value INTO base FROM public.local_settings WHERE key = 'functions_url';
  SELECT value INTO k FROM public.local_settings WHERE key = 'anon_key';
  IF base IS NULL OR k IS NULL THEN RAISE NOTICE 'local_settings not filled yet'; RETURN NULL; END IF;
  RETURN net.http_post(
    url := base || '/' || fn,
    body := body,
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || k, 'apikey', k),
    timeout_milliseconds := 900000
  );
END $$;
REVOKE ALL ON FUNCTION public.local_call(text, jsonb) FROM anon, authenticated, PUBLIC;

-- The most recent time (UTC) at or before now that falls on one of `dows` (0 = Sunday) at hh:mm.
CREATE OR REPLACE FUNCTION public.local_last_slot(dows int[], hh int, mm int)
RETURNS timestamptz LANGUAGE plpgsql STABLE AS $$
DECLARE d date := (now() AT TIME ZONE 'UTC')::date; t timestamptz;
BEGIN
  FOR i IN 0..8 LOOP
    t := ((d - i)::timestamp + make_interval(hours => hh, mins => mm)) AT TIME ZONE 'UTC';
    IF extract(dow FROM d - i)::int = ANY (dows) AND t <= now() THEN RETURN t; END IF;
  END LOOP;
  RETURN '-infinity';
END $$;

-- Both scheduled pipelines share a lock and cooldown. Manual scans are unaffected.
CREATE OR REPLACE FUNCTION public.local_background_ready()
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE until_at text;
BEGIN
  IF NOT pg_try_advisory_xact_lock(72111821) THEN RETURN false; END IF;
  SELECT value INTO until_at FROM public.local_settings WHERE key = 'background_not_before';
  IF until_at IS NOT NULL AND now() < until_at::timestamptz THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.local_runs WHERE last_done > now() - interval '3 minutes') THEN RETURN false; END IF;
  IF EXISTS (SELECT 1 FROM public.ai_jobs WHERE status = 'running' AND created_at > now() - interval '16 minutes') THEN RETURN false; END IF;
  RETURN true;
END $$;
REVOKE ALL ON FUNCTION public.local_background_ready() FROM PUBLIC, anon, authenticated;

-- One tick: fire the first job step that is due and hasn't run since its slot. Steps of the nightly
-- run are spaced by the 5-minute tick, like the old fixed schedule (≈ 1 hour for the whole night).
CREATE OR REPLACE FUNCTION public.local_tick()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  nightly timestamptz := public.local_last_slot(ARRAY[1,2,3,4,5], 22, 30);  -- weekdays, after the US close
  weekly  timestamptz := public.local_last_slot(ARRAY[5], 23, 50);          -- Fridays
  yearly  timestamptz := make_timestamptz(extract(year FROM now())::int - CASE WHEN now() < make_timestamptz(extract(year FROM now())::int, 1, 20, 6, 30, 0, 'UTC') THEN 1 ELSE 0 END, 1, 20, 6, 30, 0, 'UTC');
  steps jsonb := jsonb_build_array(
    jsonb_build_object('step', 'damodaran', 'slot', yearly, 'fn', 'damodaran-benchmarks', 'body', '{}'::jsonb),
    jsonb_build_object('step', 'rs-history', 'slot', nightly, 'fn', 'rs-history', 'body', '{"action":"daily"}'::jsonb),
    jsonb_build_object('step', 'sec-filings-1', 'slot', nightly, 'fn', 'sec-filings-watch', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'sec-filings-2', 'slot', nightly, 'fn', 'sec-filings-watch', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'sec-filings-3', 'slot', nightly, 'fn', 'sec-filings-watch', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'superperf-1', 'slot', nightly, 'fn', 'superperf-refresh', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'superperf-2', 'slot', nightly, 'fn', 'superperf-refresh', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'superperf-3', 'slot', nightly, 'fn', 'superperf-refresh', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'superperf-4', 'slot', nightly, 'fn', 'superperf-refresh', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'superperf-5', 'slot', nightly, 'fn', 'superperf-refresh', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'superperf-6', 'slot', nightly, 'fn', 'superperf-refresh', 'body', '{"trigger":"cron"}'::jsonb),
    jsonb_build_object('step', 'proven-1', 'slot', nightly, 'fn', 'proven-strength', 'body', '{"action":"batch"}'::jsonb),
    jsonb_build_object('step', 'proven-2', 'slot', nightly, 'fn', 'proven-strength', 'body', '{"action":"batch"}'::jsonb),
    jsonb_build_object('step', 'proven-3', 'slot', nightly, 'fn', 'proven-strength', 'body', '{"action":"batch"}'::jsonb),
    jsonb_build_object('step', 'lookalikes', 'slot', nightly, 'fn', 'proven-lookalikes', 'body', '{}'::jsonb),
    -- the AI's nightly market report (local model), English then Hebrew
    jsonb_build_object('step', 'ai-report-en', 'slot', nightly, 'fn', 'ai-analyst', 'body', '{"action":"report","lang":"en","fresh":true}'::jsonb),
    jsonb_build_object('step', 'ai-report-he', 'slot', nightly, 'fn', 'ai-analyst', 'body', '{"action":"report","lang":"he"}'::jsonb),
    jsonb_build_object('step', 'trim-cache', 'slot', weekly, 'sql', 'trim')
  );
  s jsonb; last timestamptz;
BEGIN
  IF NOT public.local_background_ready() THEN RETURN 'startup quiet period or another job is busy'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.local_settings WHERE key = 'anon_key') THEN RETURN 'not configured'; END IF;
  FOR s IN SELECT * FROM jsonb_array_elements(steps) LOOP
    IF s->>'fn' = 'ai-analyst' AND NOT EXISTS (SELECT 1 FROM public.local_settings WHERE key = 'background_ai' AND value = 'on') THEN CONTINUE; END IF;
    SELECT last_done INTO last FROM public.local_runs WHERE step = s->>'step';
    -- the yearly Damodaran load also runs whenever its tables are still empty (first start)
    IF s->>'step' = 'damodaran' AND last IS NOT NULL AND EXISTS (SELECT 1 FROM public.damodaran_loads) THEN CONTINUE; END IF;
    IF last IS NOT NULL AND last >= (s->>'slot')::timestamptz THEN CONTINUE; END IF;
    -- the nightly jobs work on the stock universe: wait until the first universe scan has filled it
    IF (s->>'slot')::timestamptz = nightly AND NOT EXISTS (SELECT 1 FROM public.qualified_rs_universe LIMIT 1) THEN
      RETURN 'waiting for the first universe scan';
    END IF;
    IF s ? 'sql' THEN PERFORM public.trim_yahoo_cache();
    ELSE PERFORM public.local_call(s->>'fn', s->'body'); END IF;
    INSERT INTO public.local_runs(step, last_done) VALUES (s->>'step', now())
      ON CONFLICT (step) DO UPDATE SET last_done = excluded.last_done;
    RETURN 'ran ' || (s->>'step');
  END LOOP;
  RETURN 'nothing due';
END $$;
REVOKE ALL ON FUNCTION public.local_tick() FROM anon, authenticated, PUBLIC;

-- Replace every job that called the old cloud project or ran at a fixed time (the tick does those now).
DO $$
DECLARE j record;
BEGIN
  FOR j IN SELECT jobid FROM cron.job WHERE command LIKE '%supabase.co/functions%' OR jobname IN (
    'rs-history-daily', 'sec-filings-watch', 'sec-filings-watch-late', 'proven-strength-batch', 'damodaran-benchmarks', 'trim-yahoo-cache-weekly')
  LOOP PERFORM cron.unschedule(j.jobid); END LOOP;
END $$;

-- Jobs the app switches on and off itself (scan queues, superperformance) keep their names so its
-- pause/resume buttons work; created once, so a restart keeps whatever state they were in.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-universe-queue-every-minute') THEN
    PERFORM cron.schedule('process-universe-queue-every-minute', '* * * * *', $j$SELECT public.local_call('process-universe-queue', '{"trigger":"cron"}'::jsonb)$j$);
    PERFORM cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'process-universe-queue-every-minute'), active := false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'process-fundamentals-queue-every-minute') THEN
    PERFORM cron.schedule('process-fundamentals-queue-every-minute', '* * * * *', $j$SELECT public.local_call('process-fundamentals-queue', '{"trigger":"cron"}'::jsonb)$j$);
    PERFORM cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'process-fundamentals-queue-every-minute'), active := false);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM cron.job WHERE jobname = 'superperf-refresh-every-20-min') THEN
    PERFORM cron.schedule('superperf-refresh-every-20-min', '*/20 22-23 * * 1-5', $j$SELECT public.local_call('superperf-refresh', '{"trigger":"cron"}'::jsonb)$j$);
  END IF;
  PERFORM cron.alter_job(job_id := (SELECT jobid FROM cron.job WHERE jobname = 'superperf-refresh-every-20-min'), active := false);
  PERFORM cron.schedule('local-tick', '*/5 * * * *', 'SELECT public.local_tick()');
END $$;

-- Keep the job log from growing forever (it isn't needed after a week).
CREATE OR REPLACE FUNCTION public.local_cleanup() RETURNS void LANGUAGE sql SECURITY DEFINER SET search_path = public AS $$
  DELETE FROM cron.job_run_details WHERE end_time < now() - interval '7 days';
$$;
SELECT cron.schedule('local-cleanup', '17 3 * * *', $$SELECT public.local_cleanup()$$);

-- Price history and Today's lists (every 10 minutes, one small batch at a time):
--   1. download missing daily prices (the first time: ~5 years per stock, in the background)
--   2. once the last session is in for the market, build Today's lists
--   3. then the AI writes one line per listed stock (English, then Hebrew)
CREATE OR REPLACE FUNCTION public.local_lists_tick()
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE
  sess date := public.last_closed_session();
  busy timestamptz;
BEGIN
  IF NOT public.local_background_ready() THEN RETURN 'startup quiet period or another job is busy'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.local_settings WHERE key = 'anon_key') THEN RETURN 'not configured'; END IF;
  IF NOT EXISTS (SELECT 1 FROM public.qualified_rs_universe LIMIT 1) THEN RETURN 'waiting for the universe'; END IF;
  -- something started in the last 4 minutes is still running
  SELECT max(last_done) INTO busy FROM public.local_runs WHERE step IN ('lists', 'lines-en', 'lines-he');
  IF busy > now() - interval '4 minutes' THEN RETURN 'busy'; END IF;
  IF (SELECT last_done FROM public.local_runs WHERE step = 'bars') > now() - interval '70 seconds' THEN RETURN 'busy'; END IF;

  IF EXISTS (SELECT 1 FROM public.daily_bars_due(1)) THEN
    PERFORM public.local_call('daily-bars', '{}'::jsonb);
    INSERT INTO public.local_runs(step, last_done) VALUES ('bars', now()) ON CONFLICT (step) DO UPDATE SET last_done = excluded.last_done;
    RETURN 'bars';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.today_list WHERE day = sess)
     AND EXISTS (SELECT 1 FROM public.daily_bars WHERE symbol = 'SPY' AND d = sess)
     AND coalesce((SELECT last_done FROM public.local_runs WHERE step = 'lists'), '-infinity') < now() - interval '30 minutes' THEN
    PERFORM public.local_call('daily-lists', '{}'::jsonb);
    INSERT INTO public.local_runs(step, last_done) VALUES ('lists', now()) ON CONFLICT (step) DO UPDATE SET last_done = excluded.last_done;
    RETURN 'lists';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM public.local_settings WHERE key = 'background_ai' AND value = 'on') THEN RETURN 'automatic AI is off'; END IF;
  IF EXISTS (SELECT 1 FROM public.today_list WHERE day = sess AND rank <= 15 AND ai_line IS NULL)
     AND coalesce((SELECT last_done FROM public.local_runs WHERE step = 'lines-en'), '-infinity') < now() - interval '30 minutes' THEN
    PERFORM public.local_call('ai-analyst', '{"action":"lines","lang":"en"}'::jsonb);
    INSERT INTO public.local_runs(step, last_done) VALUES ('lines-en', now()) ON CONFLICT (step) DO UPDATE SET last_done = excluded.last_done;
    RETURN 'lines-en';
  END IF;
  IF EXISTS (SELECT 1 FROM public.today_list WHERE day = sess AND rank <= 15 AND ai_line_he IS NULL)
     AND coalesce((SELECT last_done FROM public.local_runs WHERE step = 'lines-he'), '-infinity') < now() - interval '30 minutes' THEN
    PERFORM public.local_call('ai-analyst', '{"action":"lines","lang":"he"}'::jsonb);
    INSERT INTO public.local_runs(step, last_done) VALUES ('lines-he', now()) ON CONFLICT (step) DO UPDATE SET last_done = excluded.last_done;
    RETURN 'lines-he';
  END IF;
  RETURN 'nothing due';
END $$;
REVOKE ALL ON FUNCTION public.local_lists_tick() FROM anon, authenticated, PUBLIC;
SELECT cron.schedule('local-lists-tick', '2-59/10 * * * *', 'SELECT public.local_lists_tick()');

-- PC-model jobs (see migration 20261118160000_ai_jobs): once a minute, hand every answered job back to the
-- function that submitted it so it can store the result (the page also does this when it asks for the result).
CREATE OR REPLACE FUNCTION public.local_ai_jobs_tick() RETURNS int
LANGUAGE plpgsql SECURITY DEFINER SET search_path = public, extensions AS $$
DECLARE j record; n int := 0;
BEGIN
  IF to_regclass('public.ai_jobs') IS NULL THEN RETURN 0; END IF;
  FOR j IN SELECT a.id, a.fn FROM public.ai_jobs a
           WHERE a.status = 'running' AND (EXISTS (SELECT 1 FROM net._http_response r WHERE r.id = a.request_id) OR a.created_at < now() - interval '16 minutes')
           LIMIT 10 LOOP
    PERFORM public.local_call(j.fn, jsonb_build_object('action', 'finish', 'job', j.id));
    n := n + 1;
  END LOOP;
  DELETE FROM public.ai_jobs WHERE created_at < now() - interval '7 days';
  RETURN n;
END $$;
REVOKE ALL ON FUNCTION public.local_ai_jobs_tick() FROM anon, authenticated, PUBLIC;
SELECT cron.schedule('local-ai-jobs', '* * * * *', 'SELECT public.local_ai_jobs_tick()');

-- Personal app, no sign-in (Nov 27): the app uses the public key, so give it what a signed-in admin had —
-- for every table that has a sign-in-only policy, add the same permission for the app. Local only; the
-- cloud database is not changed. Safe to run on every start.
DO $$
DECLARE p record; pol text;
BEGIN
  FOR p IN SELECT DISTINCT tablename, cmd FROM pg_policies
           WHERE schemaname = 'public' AND 'authenticated' = ANY(roles) AND NOT ('anon' = ANY(roles)) AND NOT ('public' = ANY(roles))
  LOOP
    pol := 'local no sign-in: ' || lower(p.cmd);
    IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'public' AND tablename = p.tablename AND policyname = pol) THEN
      IF p.cmd = 'INSERT' THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR INSERT TO anon WITH CHECK (true)', pol, p.tablename);
      ELSIF p.cmd IN ('SELECT', 'DELETE') THEN
        EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO anon USING (true)', pol, p.tablename, p.cmd);
      ELSE
        EXECUTE format('CREATE POLICY %I ON public.%I FOR %s TO anon USING (true) WITH CHECK (true)', pol, p.tablename, p.cmd);
      END IF;
    END IF;
    EXECUTE format('GRANT %s ON public.%I TO anon', CASE WHEN p.cmd = 'ALL' THEN 'ALL' ELSE p.cmd END, p.tablename);
  END LOOP;
END $$;
GRANT USAGE ON ALL SEQUENCES IN SCHEMA public TO anon;
DO $$ BEGIN
  IF to_regclass('public.trade_positions') IS NOT NULL THEN
    ALTER TABLE public.trade_positions ALTER COLUMN user_id DROP NOT NULL;
  END IF;
END $$;

-- Drain the manually started six-month catalyst job. Idle minutes use no provider calls.
SELECT cron.schedule('local-bulk-catalyst-news', '* * * * *', $j$
  SELECT public.local_call('portfolio-live','{"action":"chart-bulk-news-tick"}'::jsonb)
  WHERE EXISTS (
    SELECT 1 FROM public.portfolio_cache
    WHERE symbol = '*' AND kind = 'chart-massive-job-v1' AND data->>'status' = 'running'
      AND COALESCE((data->>'leaseUntil')::bigint, 0) <= EXTRACT(EPOCH FROM now()) * 1000
  )
$j$);
