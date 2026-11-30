create table public.earnings_release_cache (
  symbol text not null,
  calendar_date date not null,
  payload jsonb not null,
  checked_at timestamptz not null default now(),
  primary key (symbol, calendar_date)
);

create index earnings_release_cache_calendar_date_idx on public.earnings_release_cache (calendar_date);
alter table public.earnings_release_cache enable row level security;
revoke all on public.earnings_release_cache from public, anon, authenticated;
grant select, insert, update, delete on public.earnings_release_cache to service_role;

create table public.massive_daily_sessions (
  session_date date primary key,
  bars jsonb not null,
  fetched_at timestamptz not null default now()
);

alter table public.massive_daily_sessions enable row level security;
revoke all on public.massive_daily_sessions from public, anon, authenticated;
grant select, insert, update, delete on public.massive_daily_sessions to service_role;

create function public.massive_session_subset(session_dates date[], ticker_symbols text[])
returns table (session_date date, bars jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select sessions.session_date, coalesce((
    select jsonb_object_agg(symbol, sessions.bars -> symbol)
    from unnest(ticker_symbols) as wanted(symbol)
    where sessions.bars ? symbol
  ), '{}'::jsonb)
  from public.massive_daily_sessions as sessions
  where sessions.session_date = any(session_dates);
$$;

revoke all on function public.massive_session_subset(date[], text[]) from public, anon, authenticated;
grant execute on function public.massive_session_subset(date[], text[]) to service_role;
