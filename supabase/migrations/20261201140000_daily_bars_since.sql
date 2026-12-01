-- Scans read the saved daily prices in one call per group of stocks (one row per stock, bars as a
-- JSON array [date, open, high, low, close, volume]) instead of downloading them again from Yahoo.
create or replace function public.daily_bars_since(p_symbols text[], p_since date)
returns table (symbol text, bars jsonb)
language sql
stable
security invoker
set search_path = ''
as $$
  select b.symbol, jsonb_agg(jsonb_build_array(b.d, b.o, b.h, b.l, b.c, b.v) order by b.d)
  from public.daily_bars b
  where b.symbol = any(p_symbols) and b.d >= p_since
  group by b.symbol;
$$;

revoke all on function public.daily_bars_since(text[], date) from public, anon, authenticated;
grant execute on function public.daily_bars_since(text[], date) to service_role;
