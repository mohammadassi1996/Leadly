-- Scrapfly credit meter follows Scrapfly's own number.
-- After every search (and when the Instagram tab opens) Leadly asks Scrapfly's free /account endpoint for
-- the credits used and stores it here. Used = that stored number + any calls Leadly sent after it was
-- stored. Until the first sync, Leadly's own count for the month is used. Safe to run more than once.

insert into settings (key, value) values ('scrapfly_used', '') on conflict do nothing;        -- credits used, as Scrapfly reports
insert into settings (key, value) values ('scrapfly_synced_at', '') on conflict do nothing;   -- when it was read (ISO time)

create or replace function scrapfly_credits_used() returns int
language sql stable as $$
  with s as (
    select nullif((select value from settings where key = 'scrapfly_used'), '')::int as used,
           nullif((select value from settings where key = 'scrapfly_synced_at'), '')::timestamptz as at
  )
  select case
    when s.used is not null then
      s.used + coalesce((select sum(coalesce(c.credits, c.reserved)) from scrapfly_calls c where c.called_at > s.at), 0)::int
    else
      coalesce((select sum(coalesce(c.credits, c.reserved)) from scrapfly_calls c
                where c.month = to_char(now() at time zone 'UTC', 'YYYY-MM')), 0)::int
  end
  from s
$$;

create or replace function reserve_scrapfly_call(p_budget int)
returns bigint
language plpgsql as $$
declare
  v_cap  int := coalesce((select value::int from settings where key = 'scrapfly_monthly_credit_cap'), 1000);
  v_id   bigint;
begin
  perform pg_advisory_xact_lock(727272);
  if scrapfly_credits_used() + p_budget > v_cap then
    return null;
  end if;
  insert into scrapfly_calls (reserved) values (p_budget) returning id into v_id;
  return v_id;
end $$;
