-- Leadly v1 schema.
-- All tables have Row Level Security ON and no policies, so the public anon key
-- can read nothing. The app talks to the database only from the server, over
-- SUPABASE_DB_URL, after checking the Supabase login.

-- Categories we sweep (Google place types). Food, pharmacies, florists, bulky goods are excluded on purpose.
create table if not exists categories (
  type        text primary key,          -- Google type, e.g. clothing_store
  label       text not null,             -- shown in the UI
  query       text not null,             -- textQuery sent to Google
  tier        text not null check (tier in ('top', 'maybe')),
  sort        int  not null
);

-- The starting 2 km map squares for each city (from data/sweep_squares_2km.geojson).
create table if not exists base_squares (
  code     text primary key,               -- e.g. B-07
  city     text not null check (city in ('Beirut', 'Saida', 'Tripoli')),
  min_lat  double precision not null,
  min_lng  double precision not null,
  max_lat  double precision not null,
  max_lng  double precision not null
);

-- One sweep = "find N new leads for <category> in <city>".
create table if not exists sweeps (
  id            bigint generated always as identity primary key,
  city          text not null,
  category      text not null references categories(type),
  target_leads  int  not null check (target_leads > 0),
  status        text not null default 'running'
                check (status in ('running', 'paused_quota', 'done', 'covered', 'stopped', 'error')),
  new_leads     int  not null default 0,
  duplicates    int  not null default 0,
  calls_used    int  not null default 0,
  squares_done  int  not null default 0,
  message       text,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),
  finished_at   timestamptz
);

-- The resumable checklist: map squares per city + category.
-- A square that returns 60 results (Google's cap) is marked 'split' and gets 4 pending children.
create table if not exists sweep_squares (
  id           bigint generated always as identity primary key,
  city         text not null,
  category     text not null references categories(type),
  code         text not null,              -- B-07, B-07.2, B-07.2.4 ...
  parent_id    bigint references sweep_squares(id),
  depth        int  not null default 0,
  min_lat      double precision not null,
  min_lng      double precision not null,
  max_lat      double precision not null,
  max_lng      double precision not null,
  status       text not null default 'pending'
               check (status in ('pending', 'working', 'done', 'split')),
  results      int,                        -- places Google returned for this square
  new_leads    int,
  sweep_id     bigint references sweeps(id),
  started_at   timestamptz,
  searched_at  timestamptz,
  unique (city, category, code)
);
create index if not exists sweep_squares_queue on sweep_squares (city, category, status, id);

-- Every Google call Leadly makes, counted BEFORE the call is sent.
create table if not exists api_calls (
  id          bigint generated always as identity primary key,
  called_at   timestamptz not null default now(),
  -- Google's free monthly usage resets on the 1st, Pacific time.
  month       text not null default to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM'),
  sweep_id    bigint references sweeps(id),
  square_id   bigint references sweep_squares(id),
  page        int,
  http_status int,
  results     int,
  error       text
);
create index if not exists api_calls_month on api_calls (month);

-- Leads. Google fields are refreshed on every sweep; the rep's fields are never overwritten by a sweep.
create table if not exists leads (
  id                  bigint generated always as identity primary key,
  place_id            text not null unique,
  -- from Google
  name                text,
  primary_type        text,
  types               text[] not null default '{}',
  phone               text,
  phone_intl          text,
  website             text,
  address             text,
  lat                 double precision,
  lng                 double precision,
  business_status     text,
  rating              numeric(2,1),
  reviews             int,
  maps_url            text,
  raw                 jsonb,
  -- where Leadly found it
  city                text,
  category            text references categories(type),
  first_sweep_id      bigint references sweeps(id),
  first_seen_at       timestamptz not null default now(),
  last_seen_at        timestamptz not null default now(),
  -- the rep's own data
  status              text not null default 'New'
                      check (status in ('New', 'Unfit', 'Pending', 'Accepted', 'Rejected')),
  contact_person      text,
  confirmed_phone     text,
  follow_up_date      date,
  notes               text,
  bulky_items         boolean,
  est_orders_per_day  int check (est_orders_per_day is null or est_orders_per_day >= 0),
  updated_at          timestamptz not null default now()
);
create index if not exists leads_filters on leads (city, category, status);
create index if not exists leads_first_seen on leads (first_seen_at desc);

-- Activity shown on the lead page (found by sweep, status changes).
create table if not exists lead_activity (
  id          bigint generated always as identity primary key,
  lead_id     bigint not null references leads(id) on delete cascade,
  at          timestamptz not null default now(),
  body        text not null
);
create index if not exists lead_activity_lead on lead_activity (lead_id, at desc);

-- Settings (monthly cap lives here so it can be changed without a deploy).
create table if not exists settings (
  key    text primary key,
  value  text not null
);
insert into settings (key, value) values ('monthly_call_cap', '1000') on conflict do nothing;

-- Reserve ONE Google call for this month before sending it. Returns the api_calls row id,
-- or null when the monthly cap is reached (the call must then not be sent).
-- Serialised with an advisory lock so two tabs can never overshoot.
create or replace function reserve_api_call(p_sweep bigint, p_square bigint, p_page int)
returns bigint
language plpgsql as $$
declare
  v_month text := to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM');
  v_cap   int  := coalesce((select value::int from settings where key = 'monthly_call_cap'), 1000);
  v_used  int;
  v_id    bigint;
begin
  perform pg_advisory_xact_lock(717171);
  select count(*) into v_used from api_calls where month = v_month;
  if v_used >= v_cap then
    return null;
  end if;
  insert into api_calls (month, sweep_id, square_id, page)
    values (v_month, p_sweep, p_square, p_page)
    returning id into v_id;
  return v_id;
end $$;

alter table categories    enable row level security;
alter table base_squares  enable row level security;
alter table sweeps        enable row level security;
alter table sweep_squares enable row level security;
alter table api_calls     enable row level security;
alter table leads         enable row level security;
alter table lead_activity enable row level security;
alter table settings      enable row level security;
