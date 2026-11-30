create or replace function public.massive_session_subset(session_dates date[], ticker_symbols text[])
returns table (session_date date, bars jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  -- Expand each compressed session once, then match all requested symbols together.
  with wanted as materialized (
    select distinct symbol
    from unnest(ticker_symbols) as tickers(symbol)
  )
  select sessions.session_date, coalesce(subset.bars, '{}'::jsonb)
  from public.massive_daily_sessions as sessions
  cross join lateral (
    select jsonb_object_agg(bar.key, bar.value) as bars
    from jsonb_each(sessions.bars) as bar
    join wanted on wanted.symbol = bar.key
  ) as subset
  where sessions.session_date = any(session_dates);
$$;

revoke all on function public.massive_session_subset(date[], text[]) from public, anon, authenticated;
grant execute on function public.massive_session_subset(date[], text[]) to service_role;
