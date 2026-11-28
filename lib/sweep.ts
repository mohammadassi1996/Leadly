import type postgres from 'postgres';
import { db } from './db';
import { searchPage, type GooglePlace, type Rect } from './google';
import { GOOGLE_RESULT_CAP, MIN_SQUARE_DEG, PAGES_PER_SQUARE } from './constants';

export type Sweep = {
  id: number;
  city: string;
  category: string;
  target_leads: number;
  status: 'running' | 'paused_quota' | 'done' | 'covered' | 'stopped' | 'error';
  new_leads: number;
  duplicates: number;
  calls_used: number;
  squares_done: number;
  message: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

type Square = Rect & { id: number; code: string; depth: number; city: string; category: string };

export type Quota = { month: string; used: number; cap: number; remaining: number; resetsOn: string };

/** Calls used this month vs. the hard cap. Google's month runs on Pacific time. */
export async function getQuota(sql: postgres.Sql = db()): Promise<Quota> {
  const [row] = await sql<{ month: string; used: number; cap: number; resets: string }[]>`
    with m as (select to_char(now() at time zone 'America/Los_Angeles', 'YYYY-MM') as month)
    select m.month,
           (select count(*)::int from api_calls a where a.month = m.month) as used,
           coalesce((select value::int from settings where key = 'monthly_call_cap'), 1000) as cap,
           to_char(date_trunc('month', now() at time zone 'America/Los_Angeles') + interval '1 month', 'YYYY-MM-DD') as resets
    from m`;
  return { month: row.month, used: row.used, cap: row.cap, remaining: Math.max(0, row.cap - row.used), resetsOn: row.resets };
}

/** Make sure the city + category checklist exists (copied from the 2 km base squares). */
async function ensureSquares(sql: postgres.Sql, city: string, category: string) {
  await sql`
    insert into sweep_squares (city, category, code, depth, min_lat, min_lng, max_lat, max_lng)
    select city, ${category}, code, 0, min_lat, min_lng, max_lat, max_lng
    from base_squares where city = ${city}
    on conflict (city, category, code) do nothing`;
}

export async function startSweep(city: string, category: string, target: number): Promise<Sweep> {
  const sql = db();
  const [cat] = await sql`select type from categories where type = ${category}`;
  if (!cat) throw new Error('Unknown category');
  const [base] = await sql`select 1 from base_squares where city = ${city} limit 1`;
  if (!base) throw new Error('Unknown city');
  if (!Number.isInteger(target) || target < 1 || target > 5000) throw new Error('Target must be 1 to 5,000 leads');
  // Only one active sweep per city + category, so two never fight over the same squares.
  await sql`
    update sweeps set status = 'stopped', message = 'Replaced by a newer sweep', finished_at = now(), updated_at = now()
    where city = ${city} and category = ${category} and status in ('running', 'paused_quota', 'error')`;
  await ensureSquares(sql, city, category);
  const [sweep] = await sql<Sweep[]>`
    insert into sweeps (city, category, target_leads) values (${city}, ${category}, ${target}) returning *`;
  return sweep;
}

export async function setSweepStatus(id: number, action: 'resume' | 'stop'): Promise<Sweep> {
  const sql = db();
  const [sweep] =
    action === 'stop'
      ? await sql<Sweep[]>`
          update sweeps set status = 'stopped', message = 'Stopped by you', finished_at = now(), updated_at = now()
          where id = ${id} and status in ('running', 'paused_quota', 'error') returning *`
      : await sql<Sweep[]>`
          update sweeps set status = 'running', message = null, updated_at = now()
          where id = ${id} and status in ('paused_quota', 'error', 'stopped') returning *`;
  if (!sweep) throw new Error('That sweep cannot be changed now');
  return sweep;
}

function splitSquare(sq: Square) {
  const midLat = (sq.min_lat + sq.max_lat) / 2;
  const midLng = (sq.min_lng + sq.max_lng) / 2;
  // 1 = south-west, 2 = south-east, 3 = north-west, 4 = north-east
  return [
    { n: 1, min_lat: sq.min_lat, min_lng: sq.min_lng, max_lat: midLat, max_lng: midLng },
    { n: 2, min_lat: sq.min_lat, min_lng: midLng, max_lat: midLat, max_lng: sq.max_lng },
    { n: 3, min_lat: midLat, min_lng: sq.min_lng, max_lat: sq.max_lat, max_lng: midLng },
    { n: 4, min_lat: midLat, min_lng: midLng, max_lat: sq.max_lat, max_lng: sq.max_lng },
  ];
}

function toLeadRow(p: GooglePlace) {
  return {
    place_id: p.id,
    name: p.displayName?.text ?? null,
    primary_type: p.primaryType ?? null,
    types: p.types ?? [],
    phone: p.nationalPhoneNumber ?? null,
    phone_intl: p.internationalPhoneNumber ?? null,
    website: p.websiteUri ?? null,
    address: p.formattedAddress ?? null,
    lat: p.location?.latitude ?? null,
    lng: p.location?.longitude ?? null,
    business_status: p.businessStatus ?? null,
    rating: p.rating ?? null,
    reviews: p.userRatingCount ?? null,
    maps_url: p.googleMapsUri ?? null,
    raw: p,
  };
}

export type StepResult = { sweep: Sweep; square?: { code: string; results: number; newLeads: number; split: boolean } };

async function finish(sql: postgres.Sql, id: number, status: Sweep['status'], message: string | null): Promise<Sweep> {
  const final = status !== 'running' && status !== 'paused_quota' && status !== 'error';
  const [s] = await sql<Sweep[]>`
    update sweeps set status = ${status}, message = ${message}, updated_at = now(),
      finished_at = ${final ? sql`now()` : sql`finished_at`}
    where id = ${id} returning *`;
  return s;
}

/**
 * Do one unit of work for a running sweep: search ONE map square (up to 3 pages),
 * save the leads, split the square if it hit Google's 60 cap. The browser calls this
 * in a loop, so a sweep is resumable and every request stays short.
 */
export async function runSweepStep(sweepId: number): Promise<StepResult> {
  const sql = db();
  const [sweep] = await sql<Sweep[]>`select * from sweeps where id = ${sweepId}`;
  if (!sweep) throw new Error('Sweep not found');
  if (sweep.status !== 'running') return { sweep };
  if (sweep.new_leads >= sweep.target_leads) return { sweep: await finish(sql, sweep.id, 'done', null) };

  // A square left 'working' by a closed tab goes back in the queue.
  await sql`
    update sweep_squares set status = 'pending'
    where city = ${sweep.city} and category = ${sweep.category} and status = 'working'
      and started_at < now() - interval '3 minutes'`;

  const quota = await getQuota(sql);
  if (quota.remaining < PAGES_PER_SQUARE) {
    return {
      sweep: await finish(sql, sweep.id, 'paused_quota',
        `Monthly limit reached (${quota.used} of ${quota.cap} Google calls). Resume on ${quota.resetsOn}.`),
    };
  }

  // Claim the next pending square. Ordered by code so a split area is finished before moving on.
  const [sq] = await sql<Square[]>`
    update sweep_squares set status = 'working', started_at = now(), sweep_id = ${sweep.id}
    where id = (
      select id from sweep_squares
      where city = ${sweep.city} and category = ${sweep.category} and status = 'pending'
      order by code limit 1 for update skip locked)
    returning id, code, depth, city, category, min_lat, min_lng, max_lat, max_lng`;
  if (!sq) {
    const [busy] = await sql`
      select 1 from sweep_squares where city = ${sweep.city} and category = ${sweep.category} and status = 'working' limit 1`;
    if (busy) return { sweep }; // another tab is working on the last square
    return { sweep: await finish(sql, sweep.id, 'covered', `Every square in ${sweep.city} has been searched for this category.`) };
  }

  const [cat] = await sql<{ query: string; label: string }[]>`select query, label from categories where type = ${sweep.category}`;

  const places = new Map<string, GooglePlace>();
  let pageToken: string | undefined;
  let calls = 0;
  let stopReason: { status: Sweep['status']; message: string } | null = null;

  for (let page = 1; page <= PAGES_PER_SQUARE; page++) {
    const [{ id: callId }] = await sql<{ id: number | null }[]>`select reserve_api_call(${sweep.id}, ${sq.id}, ${page}) as id`;
    if (callId == null) {
      const q = await getQuota(sql);
      stopReason = { status: 'paused_quota', message: `Monthly limit reached (${q.used} of ${q.cap} Google calls). Resume on ${q.resetsOn}.` };
      break;
    }
    calls++;
    if (pageToken) await new Promise((r) => setTimeout(r, 400)); // next-page tokens need a moment
    const res = await searchPage({ query: cat.query, type: sweep.category, rect: sq, pageToken });
    if (!res.ok) {
      await sql`update api_calls set http_status = ${res.status}, error = ${res.error} where id = ${callId}`;
      stopReason = { status: 'error', message: `Google returned an error (${res.status || 'network'}): ${res.error.slice(0, 200)}` };
      break;
    }
    await sql`update api_calls set http_status = ${res.status}, results = ${res.places.length} where id = ${callId}`;
    for (const p of res.places) if (p.id) places.set(p.id, p);
    pageToken = res.nextPageToken;
    if (!pageToken) break;
  }

  // Save leads even from a square that stopped half way; dedupe is by Google place ID.
  const rows = [...places.values()].filter((p) => p.businessStatus !== 'CLOSED_PERMANENTLY').map(toLeadRow);
  let inserted: { id: number }[] = [];
  let existing = 0;
  if (rows.length) {
    const saved = await sql<{ id: number; inserted: boolean }[]>`
      insert into leads (place_id, name, primary_type, types, phone, phone_intl, website, address, lat, lng,
                         business_status, rating, reviews, maps_url, raw, city, category, first_sweep_id)
      select x.place_id, x.name, x.primary_type, coalesce(array(select jsonb_array_elements_text(x.types)), '{}'),
             x.phone, x.phone_intl, x.website, x.address, x.lat, x.lng, x.business_status,
             x.rating, x.reviews, x.maps_url, x.raw, ${sweep.city}, ${sweep.category}, ${sweep.id}
      from jsonb_to_recordset(${sql.json(rows as unknown as postgres.JSONValue)}) as x(
        place_id text, name text, primary_type text, types jsonb, phone text, phone_intl text, website text,
        address text, lat double precision, lng double precision, business_status text, rating numeric,
        reviews int, maps_url text, raw jsonb)
      on conflict (place_id) do update set
        name = excluded.name, primary_type = excluded.primary_type, types = excluded.types,
        phone = excluded.phone, phone_intl = excluded.phone_intl, website = excluded.website,
        address = excluded.address, lat = excluded.lat, lng = excluded.lng,
        business_status = excluded.business_status, rating = excluded.rating, reviews = excluded.reviews,
        maps_url = excluded.maps_url, raw = excluded.raw, last_seen_at = now()
      returning id, (xmax = 0) as inserted`;
    inserted = saved.filter((r) => r.inserted);
    existing = saved.length - inserted.length;
    if (inserted.length) {
      const body = `Found by sweep: ${cat.label} in ${sweep.city} (square ${sq.code})`;
      await sql`insert into lead_activity (lead_id, body) select unnest(${sql.array(inserted.map((r) => r.id))}::bigint[]), ${body}`;
    }
  }

  const finishedSquare = stopReason === null;
  const hitCap = finishedSquare && places.size >= GOOGLE_RESULT_CAP;
  const canSplit = sq.max_lat - sq.min_lat > MIN_SQUARE_DEG * 2 && sq.max_lng - sq.min_lng > MIN_SQUARE_DEG * 2;
  const split = hitCap && canSplit;

  if (!finishedSquare) {
    await sql`update sweep_squares set status = 'pending', started_at = null where id = ${sq.id}`;
  } else {
    await sql`
      update sweep_squares set status = ${split ? 'split' : 'done'}, results = ${places.size},
        new_leads = ${inserted.length}, searched_at = now()
      where id = ${sq.id}`;
    if (split) {
      const kids = splitSquare(sq).map((k) => ({
        city: sq.city, category: sq.category, code: `${sq.code}.${k.n}`, parent_id: sq.id, depth: sq.depth + 1,
        min_lat: k.min_lat, min_lng: k.min_lng, max_lat: k.max_lat, max_lng: k.max_lng,
      }));
      await sql`insert into sweep_squares ${sql(kids)} on conflict (city, category, code) do nothing`;
    }
  }

  let [updated] = await sql<Sweep[]>`
    update sweeps set new_leads = new_leads + ${inserted.length}, duplicates = duplicates + ${existing},
      calls_used = calls_used + ${calls}, squares_done = squares_done + ${finishedSquare ? 1 : 0}, updated_at = now()
    where id = ${sweep.id} returning *`;

  if (stopReason) updated = await finish(sql, sweep.id, stopReason.status, stopReason.message);
  else if (updated.new_leads >= updated.target_leads) updated = await finish(sql, sweep.id, 'done', null);

  return {
    sweep: updated,
    square: { code: sq.code, results: places.size, newLeads: inserted.length, split },
  };
}

export type ChecklistRow = {
  city: string;
  category: string;
  total: number;
  done: number;
  pending: number;
  leads: number;
};

/** Progress per city + category, for the checklist on Find leads. */
export async function getChecklist(): Promise<ChecklistRow[]> {
  const sql = db();
  return sql<ChecklistRow[]>`
    select s.city, s.category,
      count(*) filter (where s.status <> 'split')::int as total,
      count(*) filter (where s.status = 'done')::int as done,
      count(*) filter (where s.status in ('pending', 'working'))::int as pending,
      coalesce((select count(*)::int from leads l where l.city = s.city and l.category = s.category), 0) as leads
    from sweep_squares s group by s.city, s.category`;
}
