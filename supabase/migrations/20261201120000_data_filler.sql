-- "Fill missing data" button: shared API allowances, per-company attempt log, filler state.

-- Requests per provider per minute (the per-day count stays in classification_usage(day, source, calls)).
create table if not exists public.api_minute_usage (
  source text not null,
  minute timestamptz not null,
  calls integer not null default 0,
  primary key (source, minute)
);
alter table public.api_minute_usage enable row level security;
revoke all on public.api_minute_usage from public, anon, authenticated;
grant select, insert, update, delete on public.api_minute_usage to service_role;

-- Take n requests from a provider's allowance if the minute and day caps allow it (atomic).
create or replace function public.api_take(p_source text, p_n integer, p_minute_cap integer, p_day_cap integer)
returns boolean
language plpgsql
security invoker
set search_path = ''
as $$
declare
  m timestamptz := date_trunc('minute', now());
  d date := (now() at time zone 'utc')::date;
  used integer;
begin
  perform pg_advisory_xact_lock(hashtext('api_take:' || p_source));
  if p_minute_cap is not null then
    select calls into used from public.api_minute_usage where source = p_source and minute = m;
    if coalesce(used, 0) + p_n > p_minute_cap then return false; end if;
  end if;
  if p_day_cap is not null then
    select calls into used from public.classification_usage where source = p_source and day = d;
    if coalesce(used, 0) + p_n > p_day_cap then return false; end if;
  end if;
  insert into public.api_minute_usage as u (source, minute, calls) values (p_source, m, p_n)
    on conflict (source, minute) do update set calls = u.calls + excluded.calls;
  insert into public.classification_usage as c (day, source, calls) values (d, p_source, p_n)
    on conflict (day, source) do update set calls = c.calls + excluded.calls;
  if random() < 0.02 then delete from public.api_minute_usage where minute < now() - interval '2 hours'; end if;
  return true;
end;
$$;

-- The provider said its daily allowance is used up: mark it so nothing else asks today.
create or replace function public.api_exhaust(p_source text, p_cap integer)
returns void
language sql
security invoker
set search_path = ''
as $$
  insert into public.classification_usage as c (day, source, calls) values ((now() at time zone 'utc')::date, p_source, p_cap)
  on conflict (day, source) do update set calls = greatest(c.calls, excluded.calls);
$$;

revoke all on function public.api_take(text, integer, integer, integer) from public, anon, authenticated;
revoke all on function public.api_exhaust(text, integer) from public, anon, authenticated;
grant execute on function public.api_take(text, integer, integer, integer) to service_role;
grant execute on function public.api_exhaust(text, integer) to service_role;

-- What the filler already tried per company and item, so it waits before asking again.
create table if not exists public.data_fill_attempts (
  symbol text not null,
  item text not null,
  tries integer not null default 0,
  last_try timestamptz not null default now(),
  result text,
  primary key (symbol, item)
);
alter table public.data_fill_attempts enable row level security;
revoke all on public.data_fill_attempts from public, anon, authenticated;
grant select, insert, update, delete on public.data_fill_attempts to service_role;

-- Small key/value memory (e.g. when the whole earnings calendar was last read).
create table if not exists public.data_fill_state (
  key text primary key,
  value jsonb not null,
  updated_at timestamptz not null default now()
);
alter table public.data_fill_state enable row level security;
revoke all on public.data_fill_state from public, anon, authenticated;
grant select, insert, update, delete on public.data_fill_state to service_role;
