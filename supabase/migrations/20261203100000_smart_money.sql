-- "Who's behind it": institutional, insider, short-interest, float and options-flow data.
-- Written by the backend (service role), readable by the app.

-- Whole-market lists (13F top buys, insider cluster buys, squeeze scores, options-flow leaders, …), one row per list.
create table if not exists public.smart_lists (
  key text primary key,
  data jsonb not null,
  as_of text,
  fetched_at timestamptz not null default now()
);

-- Per-stock details fetched when a stock is opened (part = 'owners', 'insiders', 'shorts', 'brief', 'options', …).
create table if not exists public.smart_stocks (
  symbol text not null,
  part text not null,
  data jsonb not null,
  fetched_at timestamptz not null default now(),
  primary key (symbol, part)
);

-- One row per RS stock from Equibles' screener (about 8 requests cover the whole list).
create table if not exists public.sponsorship (
  symbol text primary key,
  filer_count integer,
  filer_delta integer,
  inst_own_pct real,
  conviction_pct real,
  active_holder_change_pct real,
  short_pct real,
  days_to_cover real,
  squeeze_score real,
  insider_score real,
  net_insider_buy real,
  quarter_end date,
  short_date date,
  fetched_at timestamptz not null default now()
);

-- FINRA short interest for the whole market (Massive, every two weeks).
create table if not exists public.short_interest (
  symbol text not null,
  settlement_date date not null,
  short_interest bigint,
  avg_daily_volume bigint,
  days_to_cover real,
  primary key (symbol, settlement_date)
);
create index if not exists short_interest_date on public.short_interest (settlement_date);

-- Free float per stock (Massive).
create table if not exists public.share_float (
  symbol text primary key,
  free_float bigint,
  free_float_pct real,
  effective_date date,
  fetched_at timestamptz not null default now()
);

do $$
declare t text;
begin
  foreach t in array array['smart_lists','smart_stocks','sponsorship','short_interest','share_float'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('drop policy if exists "%s read" on public.%I', t, t);
    execute format('create policy "%s read" on public.%I for select using (true)', t, t);
    execute format('grant select on public.%I to anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to service_role', t);
  end loop;
end $$;
