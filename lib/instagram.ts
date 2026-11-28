import type postgres from 'postgres';
import { db } from './db';
import { scrape } from './scrapfly';
import { formatLbPhone, normalizeLbPhone, phonesInText, whatsappNumbersInText } from './phone';

// ---------- settings ----------

/** Most credits one Scrapfly call may cost; Scrapfly refuses (and doesn't bill) anything above. */
export const IG_PROFILE_BUDGET = Number(process.env.SCRAPFLY_PROFILE_BUDGET) || 60;
export const IG_GOOGLE_BUDGET = Number(process.env.SCRAPFLY_GOOGLE_BUDGET) || 60;
/** One search collects up to this many profile usernames from Google. */
export const IG_MAX_RESULTS = 100;
/** Google shows 10 results a page, so up to 10 pages; we stop early when a page adds nothing new. */
export const IG_MAX_GOOGLE_PAGES = 10;
export const IG_RECENT_DAYS = 30;
// Instagram's public web app id; the profile API answers only with it.
const IG_APP_ID = '936619743392459';

// ---------- parsing (pure, unit-tested) ----------

// Paths on instagram.com that are not profiles.
const NOT_PROFILES = new Set([
  'p', 'reel', 'reels', 'tv', 'explore', 'accounts', 'stories', 'direct', 'about', 'legal', 'developer', 'developers',
  'web', 'challenge', 'privacy', 'terms', 'help', 'press', 'api', 'emails', 'session', 'login', 'signup', 'tags',
  'locations', 'directory', 'topics', 'popular', 'static', 'graphql', 'ar', 'lite', 'download',
]);

/**
 * Instagram profile usernames in a Google results page. Keeps only links to a profile
 * itself (instagram.com/<name> or instagram.com/<name>/), not posts, reels or tags.
 */
export function usernamesFromGoogleHtml(html: string): string[] {
  const text = html
    .replace(/&amp;/g, '&')
    .replace(/\\u002F|\\\//g, '/')
    .replace(/%2F/gi, '/')
    .replace(/%3A/gi, ':')
    .replace(/%3F/gi, '?')
    .replace(/%26/gi, '&');
  const out: string[] = [];
  const re = /instagram\.com\/([A-Za-z0-9._]{1,30})(\/[A-Za-z0-9._-]*)?(?=$|["'?&#<>\s)\\])/g;
  for (const m of text.matchAll(re)) {
    const name = m[1].toLowerCase().replace(/\.+$/, '');
    const rest = m[2] ?? '';
    if (rest && rest !== '/') continue; // a post, reel or sub-page
    if (!name || NOT_PROFILES.has(name) || /^\d+$/.test(name) || name.startsWith('.')) continue;
    if (!out.includes(name)) out.push(name);
  }
  return out;
}

export type IgProfile = {
  username: string;
  full_name: string | null;
  bio: string;
  followers: number | null;
  following: number | null;
  posts: number | null;
  last_post: string | null; // YYYY-MM-DD
  is_private: boolean;
  is_business: boolean;
  is_professional: boolean;
  category: string | null;
  email: string | null;
  phones: string[]; // +961 form: profile contact number first, then bio
  external_url: string | null;
};

type IgUser = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** Parse Instagram's web_profile_info JSON. Returns null when the account doesn't exist. */
export function parseProfile(username: string, content: string): IgProfile | null {
  const j = JSON.parse(content);
  const u: IgUser | null = j?.data?.user ?? null;
  if (!u) return null;
  const media = u.edge_owner_to_timeline_media ?? {};
  const edges: Array<{ node?: { taken_at_timestamp?: number } }> = media.edges ?? [];
  const last = edges.reduce((m, e) => Math.max(m, e.node?.taken_at_timestamp ?? 0), 0);
  const bio: string = u.biography ?? '';
  const phones: string[] = [];
  const add = (n: string | null) => { if (n && !phones.includes(n)) phones.push(n); };
  if (u.business_phone_number) {
    const cc = u.business_phone_country_code ? String(u.business_phone_country_code) : '';
    add(normalizeLbPhone(cc && !String(u.business_phone_number).startsWith('+') ? `+${cc}${u.business_phone_number}` : String(u.business_phone_number)));
  }
  for (const n of whatsappNumbersInText(bio)) add(n);
  for (const n of phonesInText(bio)) add(n);
  for (const link of (u.bio_links ?? []) as Array<{ url?: string }>) for (const n of whatsappNumbersInText(link.url)) add(n);
  if (u.external_url) for (const n of whatsappNumbersInText(u.external_url)) add(n);
  return {
    username: (u.username ?? username).toLowerCase(),
    full_name: u.full_name || null,
    bio,
    followers: u.edge_followed_by?.count ?? null,
    following: u.edge_follow?.count ?? null,
    posts: media.count ?? null,
    last_post: last ? new Date(last * 1000).toISOString().slice(0, 10) : null,
    is_private: Boolean(u.is_private),
    is_business: Boolean(u.is_business_account),
    is_professional: Boolean(u.is_professional_account),
    category: u.category_name || u.business_category_name || u.overall_category_name || null,
    email: u.business_email || null,
    phones,
    external_url: u.external_url || null,
  };
}

/** Obvious non-shops are dropped. Returns the reason, or null when the profile looks like a business. */
export function notShopReason(p: IgProfile): string | null {
  if (p.is_private) return 'Private account';
  if (!p.bio.trim()) return 'No bio';
  if (!p.is_business && !p.is_professional) return 'Personal account';
  return null;
}

const NAME_NOISE = new Set([
  'the', 'lb', 'leb', 'lebanon', 'beirut', 'saida', 'sidon', 'tripoli', 'store', 'stores', 'shop', 'shops',
  'boutique', 'official', 'co', 'sal', 'sarl', 'by', 'and', 'concept', 'concept store', 'online',
]);

export function normName(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_.\-|•·,&@'’]+/g, ' ')
    .split(/\s+/)
    .filter((w) => w && !NAME_NOISE.has(w))
    .join('')
    .replace(/[^a-z0-9\u0600-\u06ff]/g, '');
}

/** Names close enough that the rep should look, but never close enough to merge on their own. */
export function similarNames(a: string | null | undefined, b: string | null | undefined): boolean {
  const x = normName(a);
  const y = normName(b);
  if (x.length < 3 || y.length < 3) return false;
  if (x === y) return true;
  const [s, l] = x.length <= y.length ? [x, y] : [y, x];
  return s.length >= 5 && l.includes(s);
}

// ---------- the search engine ----------

export type IgSearch = {
  id: number;
  term: string;
  city: string;
  category: string | null;
  query: string;
  status: 'running' | 'paused_quota' | 'done' | 'stopped' | 'error';
  google_pages: number;
  google_done: boolean;
  found: number;
  already_had: number;
  checked: number;
  saved: number;
  merged: number;
  not_shop: number;
  failed: number;
  credits_used: number;
  message: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
};

export type CreditQuota = { month: string; used: number; cap: number; remaining: number; resetsOn: string };

/** Scrapfly credits used this calendar month (UTC), counting reservations not yet settled. */
export async function getCreditQuota(sql: postgres.Sql = db()): Promise<CreditQuota> {
  const [r] = await sql<{ month: string; used: number; cap: number; resets: string }[]>`
    with m as (select to_char(now() at time zone 'UTC', 'YYYY-MM') as month)
    select m.month,
      (select coalesce(sum(coalesce(credits, reserved)), 0)::int from scrapfly_calls c where c.month = m.month) as used,
      coalesce((select value::int from settings where key = 'scrapfly_monthly_credit_cap'), 1000) as cap,
      to_char(date_trunc('month', now() at time zone 'UTC') + interval '1 month', 'YYYY-MM-DD') as resets
    from m`;
  return { month: r.month, used: r.used, cap: r.cap, remaining: Math.max(0, r.cap - r.used), resetsOn: r.resets };
}

export function buildQuery(term: string, city: string) {
  return `${term} ${city} site:instagram.com`;
}

/** The same term + city searched in the last 30 days, if any. */
export async function recentSearch(term: string, city: string) {
  const [r] = await db()<IgSearch[]>`
    select * from ig_searches
    where lower(term) = lower(${term}) and city = ${city} and created_at > now() - make_interval(days => ${IG_RECENT_DAYS})
    order by created_at desc limit 1`;
  return r ?? null;
}

export async function startIgSearch(opts: { category: string; city: string; force?: boolean }) {
  const sql = db();
  const [cat] = await sql<{ type: string; query: string }[]>`select type, query from categories where type = ${opts.category}`;
  if (!cat) throw new Error('Unknown category');
  const [base] = await sql`select 1 from base_squares where city = ${opts.city} limit 1`;
  if (!base) throw new Error('Unknown city');
  const term = cat.query;
  if (!opts.force) {
    const recent = await recentSearch(term, opts.city);
    if (recent) return { search: null, recent };
  }
  await sql`
    update ig_searches set status = 'stopped', message = 'Replaced by a newer search', finished_at = now(), updated_at = now()
    where lower(term) = lower(${term}) and city = ${opts.city} and status in ('running', 'paused_quota', 'error')`;
  const [search] = await sql<IgSearch[]>`
    insert into ig_searches (term, city, category, query) values (${term}, ${opts.city}, ${cat.type}, ${buildQuery(term, opts.city)})
    returning *`;
  return { search, recent: null };
}

export async function setIgSearchStatus(id: number, action: 'resume' | 'stop'): Promise<IgSearch> {
  const sql = db();
  const [s] =
    action === 'stop'
      ? await sql<IgSearch[]>`
          update ig_searches set status = 'stopped', message = 'Stopped by you', finished_at = now(), updated_at = now()
          where id = ${id} and status in ('running', 'paused_quota', 'error') returning *`
      : await sql<IgSearch[]>`
          update ig_searches set status = 'running', message = null, finished_at = null, updated_at = now()
          where id = ${id} and status in ('paused_quota', 'error', 'stopped') returning *`;
  if (!s) throw new Error('That search cannot be changed now');
  return s;
}

async function finish(sql: postgres.Sql, id: number, status: IgSearch['status'], message: string | null) {
  const final = status === 'done' || status === 'stopped';
  const [s] = await sql<IgSearch[]>`
    update ig_searches set status = ${status}, message = ${message}, updated_at = now(),
      finished_at = ${final ? sql`now()` : null}
    where id = ${id} returning *`;
  return s;
}

/** Reserve credits, or say why not. */
async function reserve(sql: postgres.Sql, searchId: number, kind: 'google' | 'profile', target: string, budget: number) {
  const [{ id }] = await sql<{ id: number | null }[]>`select reserve_scrapfly_call(${searchId}, ${kind}, ${target}, ${budget}) as id`;
  return id;
}

async function settle(sql: postgres.Sql, callId: number, searchId: number, r: { status: number; cost: number | null; error?: string }, budget: number) {
  // Unknown cost after a failure counts as 0 (Scrapfly doesn't bill failed calls); unknown after success counts as the budget.
  const credits = r.cost ?? (r.error ? 0 : budget);
  await sql`update scrapfly_calls set credits = ${credits}, http_status = ${r.status}, error = ${r.error ?? null} where id = ${callId}`;
  await sql`update ig_searches set credits_used = credits_used + ${credits}, updated_at = now() where id = ${searchId}`;
  return credits;
}

function quotaMessage(q: CreditQuota) {
  return `Monthly Scrapfly limit reached (${q.used} of ${q.cap} credits). Resume on ${q.resetsOn}.`;
}

export type IgStepResult = {
  search: IgSearch;
  event?:
    | { kind: 'google'; page: number; found: number; fresh: number; credits: number }
    | { kind: 'profile'; username: string; outcome: string; reason?: string | null; leadId?: number | null; credits: number };
};

/**
 * One unit of work, at most ONE Scrapfly call: either the next Google results page,
 * or the next new username's profile. The browser calls this in a loop, like sweeps.
 */
export async function runIgStep(searchId: number): Promise<IgStepResult> {
  const sql = db();
  const [search] = await sql<IgSearch[]>`select * from ig_searches where id = ${searchId}`;
  if (!search) throw new Error('Search not found');
  if (search.status !== 'running') return { search };

  // A profile left 'working' by a closed tab goes back in the queue.
  await sql`update ig_candidates set status = 'pending', started_at = null
            where search_id = ${search.id} and status = 'working' and started_at < now() - interval '4 minutes'`;

  if (!search.google_done) return googleStep(sql, search);

  const [cand] = await sql<{ id: number; username: string }[]>`
    update ig_candidates set status = 'working', started_at = now()
    where id = (select id from ig_candidates where search_id = ${search.id} and status = 'pending' order by id limit 1 for update skip locked)
    returning id, username`;
  if (!cand) {
    const [busy] = await sql`select 1 from ig_candidates where search_id = ${search.id} and status = 'working' limit 1`;
    if (busy) return { search };
    return { search: await finish(sql, search.id, 'done', null) };
  }
  return profileStep(sql, search, cand);
}

async function googleStep(sql: postgres.Sql, search: IgSearch): Promise<IgStepResult> {
  const page = search.google_pages + 1;
  const callId = await reserve(sql, search.id, 'google', `page ${page}`, IG_GOOGLE_BUDGET);
  if (callId == null) return { search: await finish(sql, search.id, 'paused_quota', quotaMessage(await getCreditQuota(sql))) };
  const params = new URLSearchParams({ q: search.query, hl: 'en', gl: 'lb', num: '100' });
  if (page > 1) params.set('start', String(search.google_pages * 10));
  const r = await scrape({ url: `https://www.google.com/search?${params}`, costBudget: IG_GOOGLE_BUDGET, country: 'lb' });
  const ok = r.ok && r.targetStatus === 200;
  const error = ok ? undefined : r.ok ? `Google answered ${r.targetStatus}` : r.error;
  const credits = await settle(sql, callId, search.id, { status: r.status, cost: r.cost, error }, IG_GOOGLE_BUDGET);
  if (!ok) {
    return { search: await finish(sql, search.id, 'error', `Google search failed: ${String(error).slice(0, 200)}`) };
  }

  const names = usernamesFromGoogleHtml(r.ok ? r.content : '').slice(0, Math.max(0, IG_MAX_RESULTS - search.found));
  let fresh = 0;
  if (names.length) {
    // New to this search?
    const added = await sql<{ username: string }[]>`
      insert into ig_candidates (search_id, username)
      select ${search.id}, u from unnest(${sql.array(names)}::text[]) u
      on conflict (search_id, username) do nothing returning username`;
    fresh = added.length;
    if (fresh) {
      // Skip for free whatever Leadly already has: a lead with this username, a Google lead whose website is
      // this profile (link it now, no credits), or a profile checked before and rejected.
      const freshNames = added.map((a) => a.username);
      await sql`
        update leads set ig_username = m.uname, updated_at = now()
        from (
          select distinct on (n.uname) n.uname, l.id
          from unnest(${sql.array(freshNames)}::text[]) as n(uname)
          join leads l on l.ig_username is null
            and lower(l.website) ~ ('instagram\\.com/' || replace(n.uname, '.', '\\.') || '/?($|\\?)')
          where not exists (select 1 from leads x where x.ig_username = n.uname)
          order by n.uname, l.id
        ) m
        where leads.id = m.id`;
      await sql`
        update ig_candidates c set status = 'already_had', done_at = now(),
          reason = case when l.id is not null then 'Already a lead' else 'Checked before: ' || coalesce(p.reason, p.outcome) end,
          lead_id = l.id
        from unnest(${sql.array(freshNames)}::text[]) as n(uname)
        left join leads l on l.ig_username = n.uname
        left join ig_profiles p on p.username = n.uname
        where c.search_id = ${search.id} and c.username = n.uname and (l.id is not null or p.username is not null)`;
    }
  }
  const [counts] = await sql<{ found: number; had: number }[]>`
    select count(*)::int as found, count(*) filter (where status = 'already_had')::int as had
    from ig_candidates where search_id = ${search.id}`;
  const done = counts.found >= IG_MAX_RESULTS || fresh === 0 || page >= IG_MAX_GOOGLE_PAGES;
  const [updated] = await sql<IgSearch[]>`
    update ig_searches set google_pages = ${page}, google_done = ${done}, found = ${counts.found}, already_had = ${counts.had}, updated_at = now()
    where id = ${search.id} returning *`;
  return { search: updated, event: { kind: 'google', page, found: names.length, fresh, credits } };
}

async function profileStep(sql: postgres.Sql, search: IgSearch, cand: { id: number; username: string }): Promise<IgStepResult> {
  const u = cand.username;
  const callId = await reserve(sql, search.id, 'profile', u, IG_PROFILE_BUDGET);
  if (callId == null) {
    await sql`update ig_candidates set status = 'pending', started_at = null where id = ${cand.id}`;
    return { search: await finish(sql, search.id, 'paused_quota', quotaMessage(await getCreditQuota(sql))) };
  }
  const r = await scrape({
    url: `https://i.instagram.com/api/v1/users/web_profile_info/?username=${encodeURIComponent(u)}`,
    costBudget: IG_PROFILE_BUDGET,
    proxyPool: 'public_residential_pool',
    headers: { 'x-ig-app-id': IG_APP_ID },
  });

  let profile: IgProfile | null = null;
  let failReason: string | null = null;
  if (!r.ok) failReason = r.error;
  else if (r.targetStatus === 404) failReason = 'Profile not found';
  else if (r.targetStatus !== 200) failReason = `Instagram answered ${r.targetStatus}`;
  else {
    try {
      profile = parseProfile(u, r.content);
      if (!profile) failReason = 'Profile not found';
    } catch {
      failReason = 'Instagram sent something that is not a profile';
    }
  }
  const credits = await settle(sql, callId, search.id, { status: r.status, cost: r.cost, error: profile ? undefined : failReason ?? undefined }, IG_PROFILE_BUDGET);

  if (!profile) {
    // A Scrapfly-side failure (blocked, timeout, no credits) is worth retrying later, so only a real
    // "doesn't exist" answer is remembered forever.
    const permanent = failReason === 'Profile not found';
    if (permanent) await sql`insert into ig_profiles (username, outcome, reason) values (${u}, 'failed', ${failReason}) on conflict (username) do nothing`;
    await sql`update ig_candidates set status = 'failed', reason = ${failReason}, done_at = now() where id = ${cand.id}`;
    let [s] = await sql<IgSearch[]>`update ig_searches set failed = failed + 1, checked = checked + 1, updated_at = now() where id = ${search.id} returning *`;
    // Two failures in a row with nothing working in between usually means a block; stop and save credits.
    const last = await sql<{ status: string }[]>`
      select status from ig_candidates where search_id = ${search.id} and done_at is not null and status <> 'already_had'
      order by done_at desc, id desc limit 2`;
    if (!permanent && last.length === 2 && last.every((x) => x.status === 'failed')) {
      s = await finish(sql, search.id, 'error', `Two profile checks failed in a row (${String(failReason).slice(0, 160)}). Resume to try again.`);
    }
    return { search: s, event: { kind: 'profile', username: u, outcome: 'failed', reason: failReason, credits } };
  }

  const reject = notShopReason(profile);
  if (reject) {
    await sql`insert into ig_profiles (username, outcome, reason, data) values (${u}, 'not_shop', ${reject}, ${sql.json(profile as unknown as postgres.JSONValue)})
              on conflict (username) do update set checked_at = now(), outcome = excluded.outcome, reason = excluded.reason, data = excluded.data`;
    await sql`update ig_candidates set status = 'not_shop', reason = ${reject}, done_at = now() where id = ${cand.id}`;
    const [s] = await sql<IgSearch[]>`update ig_searches set not_shop = not_shop + 1, checked = checked + 1, updated_at = now() where id = ${search.id} returning *`;
    return { search: s, event: { kind: 'profile', username: u, outcome: 'not_shop', reason: reject, credits } };
  }

  const { leadId, merged } = await saveProfile(sql, search, profile);
  await sql`insert into ig_profiles (username, outcome, data) values (${u}, ${merged ? 'merged' : 'saved'}, ${sql.json(profile as unknown as postgres.JSONValue)})
            on conflict (username) do update set checked_at = now(), outcome = excluded.outcome, reason = null, data = excluded.data`;
  await sql`update ig_candidates set status = ${merged ? 'merged' : 'saved'}, lead_id = ${leadId}, done_at = now() where id = ${cand.id}`;
  const [s] = merged
    ? await sql<IgSearch[]>`update ig_searches set merged = merged + 1, checked = checked + 1, updated_at = now() where id = ${search.id} returning *`
    : await sql<IgSearch[]>`update ig_searches set saved = saved + 1, checked = checked + 1, updated_at = now() where id = ${search.id} returning *`;
  return { search: s, event: { kind: 'profile', username: u, outcome: merged ? 'merged' : 'saved', leadId, credits } };
}

/**
 * Save a checked profile. Merge into an existing lead when the phone (+961 form) or the Instagram link
 * matches; otherwise insert a new Instagram lead and flag a similar name in the same city for review.
 */
export async function saveProfile(sql: postgres.Sql, search: Pick<IgSearch, 'id' | 'city' | 'category'>, p: IgProfile) {
  const igFields = {
    ig_username: p.username,
    ig_full_name: p.full_name,
    ig_followers: p.followers,
    ig_following: p.following,
    ig_posts: p.posts,
    ig_last_post: p.last_post,
    ig_bio: p.bio,
    ig_category: p.category,
    ig_email: p.email,
    ig_phone: p.phones[0] ?? null,
    ig_external_url: p.external_url,
    ig_search_id: search.id,
  };
  const linkPattern = `instagram\\.com/${p.username.replace(/\./g, '\\.')}/?($|\\?)`;
  const matches = await sql<{ id: number; ig_username: string | null; name: string | null }[]>`
    select id, ig_username, name from leads
    where ig_username = ${p.username}
       or (ig_username is null and (
            (${p.phones.length > 0} and (phone_norm = any(${sql.array(p.phones)}::text[])
                                          or normalize_lb_phone(confirmed_phone) = any(${sql.array(p.phones)}::text[])))
            or lower(website) ~ ${linkPattern}))
    order by (ig_username = ${p.username}) desc nulls last, (city = ${search.city}) desc, id
    limit 1`;
  const match = matches[0];
  if (match) {
    await sql`update leads set ${sql(igFields)}, ig_checked_at = now(), updated_at = now(),
                phone = coalesce(phone, ${p.phones[0] ? formatLbPhone(p.phones[0]) : null}),
                phone_intl = coalesce(phone_intl, ${p.phones[0] ?? null})
              where id = ${match.id}`;
    await sql`insert into lead_activity (lead_id, body) values (${match.id}, ${`Instagram @${p.username} added (same phone or link)`})`;
    return { leadId: match.id, merged: true };
  }

  const name = p.full_name?.trim() || p.username;
  const [row] = await sql<{ id: number }[]>`
    insert into leads ${sql({
      ...igFields,
      name,
      phone: p.phones[0] ? formatLbPhone(p.phones[0]) : null,
      phone_intl: p.phones[0] ?? null,
      website: p.external_url,
      city: search.city,
      category: search.category,
    })}
    returning id`;
  await sql`update leads set ig_checked_at = now() where id = ${row.id}`;
  await sql`insert into lead_activity (lead_id, body) values (${row.id}, ${`Found on Instagram: @${p.username} (search "${search.category ?? ''}" in ${search.city})`})`;

  // A similar name in the same city: flag for the rep, never merge on a name alone.
  const others = await sql<{ id: number; name: string | null }[]>`
    select id, name from leads where city = ${search.city} and id <> ${row.id} and name is not null`;
  const twin = others.find((o) => similarNames(o.name, name) || similarNames(o.name, p.username));
  if (twin) {
    await sql`update leads set possible_duplicate_of = ${twin.id} where id = ${row.id}`;
    await sql`insert into lead_activity (lead_id, body) values (${row.id}, ${`Name looks like "${twin.name}" in ${search.city}. Check if it's the same shop.`})`;
  }
  return { leadId: row.id, merged: false };
}

export async function recentIgSearches(limit = 15) {
  return db()<(IgSearch & { category_label: string | null })[]>`
    select s.*, c.label as category_label from ig_searches s left join categories c on c.type = s.category
    order by s.created_at desc limit ${limit}`;
}
