-- Instagram as a second lead source.
-- One Instagram search = ONE DuckDuckGo search "<category> in <city> [<area>] Lebanon site:instagram.com" fetched through
-- Scrapfly (1 credit). Each result's summary already carries followers, following, posts and the bio,
-- so no profile pages are opened. Safe to run more than once.

-- Lebanese phone numbers in one shape (+961XXXXXXXX) so a Google lead and an Instagram
-- profile with the same number can be matched. Returns null for anything that isn't Lebanese.
create or replace function normalize_lb_phone(p text) returns text
language plpgsql immutable as $$
declare d text;
begin
  if p is null then return null; end if;
  d := regexp_replace(p, '\D', '', 'g');
  if d like '00%' then d := substr(d, 3); end if;
  if d like '961%' and length(d) >= 10 then d := substr(d, 4);
  elsif left(btrim(p), 1) = '+' then return null;   -- another country
  end if;
  d := regexp_replace(d, '^0', '');
  if length(d) not in (7, 8) then return null; end if;
  return '+961' || d;
end $$;

-- Leads can now come from Instagram only, so a Google place ID is optional.
alter table leads alter column place_id drop not null;
alter table leads add column if not exists phone_norm text
  generated always as (normalize_lb_phone(coalesce(phone_intl, phone))) stored;
create index if not exists leads_phone_norm on leads (phone_norm);

alter table leads add column if not exists ig_username     text;
alter table leads add column if not exists ig_name         text;
alter table leads add column if not exists ig_followers    int;
alter table leads add column if not exists ig_following    int;
alter table leads add column if not exists ig_posts        int;
alter table leads add column if not exists ig_bio          text;
alter table leads add column if not exists ig_phones       text[] not null default '{}';  -- +961 form, from the bio
alter table leads add column if not exists ig_seen_at      timestamptz;
alter table leads add column if not exists ig_search_id    bigint;
-- Set when an Instagram lead has a name very close to another lead in the same city.
-- The rep decides; Leadly never merges on a name alone.
alter table leads add column if not exists possible_duplicate_of bigint references leads(id) on delete set null;

do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'leads_ig_username_key') then
    alter table leads add constraint leads_ig_username_key unique (ig_username);
  end if;
end $$;
create index if not exists leads_ig_followers on leads (ig_followers);

-- Every Instagram search the rep runs: the log behind "searched in the last 30 days" and the results list.
create table if not exists ig_searches (
  id           bigint generated always as identity primary key,
  category     text references categories(type),
  city         text not null,
  area         text,                       -- optional detail the rep typed, e.g. Achrafieh
  query        text not null,
  status       text not null check (status in ('done', 'error', 'paused_quota')),
  found        int  not null default 0,    -- Instagram profiles in the results
  saved        int  not null default 0,    -- new leads
  merged       int  not null default 0,    -- added to an existing Google lead (same phone or link)
  already_had  int  not null default 0,    -- already an Instagram lead (numbers refreshed)
  skipped      int  not null default 0,    -- summary cut short (no follower counts) or not a profile
  credits      int  not null default 0,
  message      text,
  results      jsonb not null default '[]',
  created_at   timestamptz not null default now()
);
create index if not exists ig_searches_recent on ig_searches (lower(query), created_at desc);

-- Every Scrapfly call, counted BEFORE it is sent with its worst-case cost (the cost_budget sent to
-- Scrapfly), then corrected to the real cost. The monthly cap is in credits, by calendar month (UTC).
create table if not exists scrapfly_calls (
  id          bigint generated always as identity primary key,
  called_at   timestamptz not null default now(),
  month       text not null default to_char(now() at time zone 'UTC', 'YYYY-MM'),
  search_id   bigint references ig_searches(id) on delete set null,
  reserved    int  not null,
  credits     int,
  http_status int,
  error       text
);
create index if not exists scrapfly_calls_month on scrapfly_calls (month);

insert into settings (key, value) values ('scrapfly_monthly_credit_cap', '1000') on conflict do nothing;

-- Reserve credits for ONE Scrapfly call. Returns the scrapfly_calls id, or null when the call could push
-- this month past the cap (it must then not be sent). Serialised like reserve_api_call.
create or replace function reserve_scrapfly_call(p_budget int)
returns bigint
language plpgsql as $$
declare
  v_month text := to_char(now() at time zone 'UTC', 'YYYY-MM');
  v_cap   int  := coalesce((select value::int from settings where key = 'scrapfly_monthly_credit_cap'), 1000);
  v_used  int;
  v_id    bigint;
begin
  perform pg_advisory_xact_lock(727272);
  select coalesce(sum(coalesce(credits, reserved)), 0) into v_used from scrapfly_calls where month = v_month;
  if v_used + p_budget > v_cap then
    return null;
  end if;
  insert into scrapfly_calls (month, reserved) values (v_month, p_budget) returning id into v_id;
  return v_id;
end $$;

alter table ig_searches    enable row level security;
alter table scrapfly_calls enable row level security;
