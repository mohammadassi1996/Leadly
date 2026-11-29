import type postgres from 'postgres';
import { db } from './db';
import { scrape, scrapflyAccount } from './scrapfly';
import { formatLbPhone, phonesInText, whatsappNumbersInText } from './phone';

/** Most credits one search may cost; Scrapfly refuses (and doesn't bill) anything above. A plain fetch costs 1. */
export const IG_SEARCH_BUDGET = Number(process.env.SCRAPFLY_SEARCH_BUDGET) || 5;
export const IG_RECENT_DAYS = 30;

// ---------- parsing (pure, unit-tested) ----------

// Paths on instagram.com that are not profiles.
const NOT_PROFILES = new Set([
  'p', 'reel', 'reels', 'tv', 'explore', 'accounts', 'stories', 'direct', 'about', 'legal', 'developer', 'developers',
  'web', 'challenge', 'privacy', 'terms', 'help', 'press', 'api', 'popular', 'directory', 'topics', 'tags', 'locations',
]);

/** "41K" -> 41000, "1.2M" -> 1200000, "4,336" -> 4336 */
export function parseCount(s: string): number | null {
  const m = /^([\d.,]+)\s*([KkMm])?$/.exec(s.trim());
  if (!m) return null;
  const mult = m[2] ? (m[2].toLowerCase() === 'k' ? 1e3 : 1e6) : 1;
  const n = mult === 1 ? Number(m[1].replace(/,/g, '')) : Number(m[1].replace(/,/g, '.').replace(/\.(?=.*\.)/g, ''));
  return Number.isFinite(n) ? Math.round(n * mult) : null;
}

const decodeEntities = (s: string) =>
  s
    .replace(/<[^>]+>/g, '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/[\u200e\u200f]/g, '')
    .trim();

export type IgResult = {
  username: string;
  name: string | null;
  followers: number | null;
  following: number | null;
  posts: number | null;
  bio: string | null;
  phones: string[]; // +961 form
  complete: boolean; // false when the summary was cut short (no follower counts); still saved, numbers left empty
};

/** The username in an Instagram link, only when it points at a profile (not a post, reel or list page). */
export function profileUsername(url: string): string | null {
  const m = /^https?:\/\/(?:www\.|m\.)?instagram\.com\/([A-Za-z0-9._]{1,30})\/?(?:[?#].*)?$/.exec(url.trim());
  if (!m) return null;
  const u = m[1].toLowerCase();
  return NOT_PROFILES.has(u) || /^\d+$/.test(u) ? null : u;
}

/** Parse one result summary: "41K Followers, 4,336 Following, 1,590 Posts - Name (@user) on Instagram: "bio"" */
export function parseSummary(username: string, title: string, snippet: string): IgResult {
  const counts = /([\d.,]+\s*[KkMm]?)\s+Followers?,\s*([\d.,]+\s*[KkMm]?)\s+Following,\s*([\d.,]+\s*[KkMm]?)\s+Posts?/i.exec(snippet);
  const bioMatch = /on Instagram:\s*["“](.*?)(?:["”]\s*$|$)/s.exec(snippet);
  const bio = bioMatch ? bioMatch[1].trim() || null : null;
  // Name: from the title "Name (@user) • Instagram photos and videos", else from the summary.
  const fromTitle = /^(.*?)\s*\(@[^)]+\)/.exec(title)?.[1]?.trim();
  const fromSnippet = /Posts?\s*-\s*(?:See Instagram photos and videos from\s*)?(.*?)\s*\(@/i.exec(snippet)?.[1]?.trim();
  const phones: string[] = [];
  for (const n of [...whatsappNumbersInText(bio), ...phonesInText(bio)]) if (!phones.includes(n)) phones.push(n);
  const followers = counts ? parseCount(counts[1]) : null;
  return {
    username,
    name: fromTitle || fromSnippet || null,
    followers,
    following: counts ? parseCount(counts[2]) : null,
    posts: counts ? parseCount(counts[3]) : null,
    bio,
    phones,
    complete: followers != null,
  };
}

/** Instagram profiles in a DuckDuckGo HTML results page (html.duckduckgo.com/html). */
export function parseDdgResults(html: string): IgResult[] {
  const out: IgResult[] = [];
  const blocks = html.split(/<div class="result results_links/).slice(1);
  for (const b of blocks) {
    const a = /class="result__a"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/.exec(b);
    if (!a) continue;
    let href = a[1].replace(/&amp;/g, '&');
    const uddg = /[?&]uddg=([^&]+)/.exec(href);
    if (uddg) href = decodeURIComponent(uddg[1]);
    if (href.startsWith('//')) href = 'https:' + href;
    const username = profileUsername(href);
    if (!username || out.some((r) => r.username === username)) continue;
    const snip = /class="result__snippet"[^>]*>([\s\S]*?)<\/a>/.exec(b)?.[1] ?? '';
    out.push(parseSummary(username, decodeEntities(a[2]), decodeEntities(snip)));
  }
  return out;
}

const NAME_NOISE = new Set([
  'the', 'lb', 'leb', 'lebanon', 'beirut', 'saida', 'sidon', 'tripoli', 'store', 'stores', 'shop', 'shops',
  'boutique', 'official', 'co', 'sal', 'sarl', 'by', 'and', 'concept', 'online', 'in', 'for', 'of',
  // Category words: two shops sharing only "shoes" are not the same shop.
  'shoe', 'shoes', 'sneakers', 'sneaker', 'footwear', 'fashion', 'clothing', 'clothes', 'wear', 'style', 'collection',
  'kids', 'baby', 'gift', 'gifts', 'toys', 'toy', 'books', 'book', 'library', 'cosmetics', 'beauty', 'makeup', 'sport',
  'sports', 'sportswear', 'jewelry', 'jewellery', 'phones', 'phone', 'mobile', 'mobiles', 'electronics', 'home',
  'pet', 'pets', 'luxury', 'outlet', 'thrift', 'vintage', 'women', 'men', 'mall', 'center', 'centre', 'group',
]);

export function normName(s: string | null | undefined): string {
  if (!s) return '';
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_.\-|•·,&@'’()]+/g, ' ')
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
  return s.length >= 6 && l.includes(s);
}

/** "Shoes in Beirut Achrafieh Lebanon site:instagram.com". Saida is searched as Sidon, its common English name. */
export function buildQuery(categoryLabel: string, city: string, area?: string | null) {
  const place = city === 'Saida' ? 'Sidon' : city;
  return [categoryLabel, 'in', place, area?.trim() || null, 'Lebanon', 'site:instagram.com'].filter(Boolean).join(' ');
}

// ---------- search + save ----------

export type IgSearchResultRow = {
  username: string;
  name: string | null;
  followers: number | null;
  posts: number | null;
  phone: string | null;
  outcome: 'saved' | 'merged' | 'already_had' | 'skipped';
  lead_id: number | null;
  note?: string | null;
};

export type IgSearch = {
  id: number;
  category: string | null;
  city: string;
  area: string | null;
  query: string;
  status: 'done' | 'error' | 'paused_quota';
  found: number;
  saved: number;
  merged: number;
  already_had: number;
  skipped: number;
  credits: number;
  message: string | null;
  results: IgSearchResultRow[];
  created_at: string;
};

export type CreditQuota = { month: string; used: number; cap: number; remaining: number; resetsOn: string; syncedAt: string | null };

/**
 * Scrapfly credits used: the number Scrapfly last reported (synced after every search and when the
 * Instagram tab opens), plus anything Leadly sent since. Before the first sync, Leadly's own count.
 */
export async function getCreditQuota(sql: postgres.Sql = db()): Promise<CreditQuota> {
  const [r] = await sql<{ month: string; used: number; cap: number; resets: string; synced: string | null }[]>`
    select to_char(now() at time zone 'UTC', 'YYYY-MM') as month,
      scrapfly_credits_used() as used,
      coalesce((select value::int from settings where key = 'scrapfly_monthly_credit_cap'), 1000) as cap,
      to_char(date_trunc('month', now() at time zone 'UTC') + interval '1 month', 'YYYY-MM-DD') as resets,
      nullif((select value from settings where key = 'scrapfly_synced_at'), '') as synced`;
  return { month: r.month, used: r.used, cap: r.cap, remaining: Math.max(0, r.cap - r.used), resetsOn: r.resets, syncedAt: r.synced };
}

/** Ask Scrapfly (free call) how many credits are used and store it. Returns the fresh quota either way. */
export async function syncCreditQuota(sql: postgres.Sql = db()): Promise<CreditQuota> {
  const acct = await scrapflyAccount();
  if (acct) {
    const at = new Date().toISOString();
    await sql`
      insert into settings (key, value) values ('scrapfly_used', ${String(acct.used)}), ('scrapfly_synced_at', ${at})
      on conflict (key) do update set value = excluded.value`;
  }
  return getCreditQuota(sql);
}

export async function recentIgSearches(limit = 15) {
  return db()<(IgSearch & { category_label: string | null })[]>`
    select s.*, c.label as category_label from ig_searches s left join categories c on c.type = s.category
    order by s.created_at desc limit ${limit}`;
}

/**
 * Run one Instagram search: one DuckDuckGo results page through Scrapfly (about 10 profiles, 1 credit),
 * then save every profile whose summary has follower counts. Returns { recent } instead when the same
 * search ran in the last 30 days and force isn't set.
 */
export async function runIgSearch(opts: { category: string; city: string; area?: string; force?: boolean }) {
  const sql = db();
  const [cat] = await sql<{ type: string; label: string }[]>`select type, label from categories where type = ${opts.category}`;
  if (!cat) throw new Error('Unknown category');
  const [base] = await sql`select 1 from base_squares where city = ${opts.city} limit 1`;
  if (!base) throw new Error('Unknown city');
  const area = opts.area?.replace(/\s+/g, ' ').trim().slice(0, 60) || null;
  if (area && !/^[\p{L}\p{N} '.-]+$/u.test(area)) throw new Error('Area can only have letters, numbers and spaces');
  const query = buildQuery(cat.label, opts.city, area);

  if (!opts.force) {
    const [recent] = await sql<IgSearch[]>`
      select * from ig_searches where lower(query) = lower(${query}) and status = 'done'
        and created_at > now() - make_interval(days => ${IG_RECENT_DAYS})
      order by created_at desc limit 1`;
    if (recent) return { search: null, recent };
  }

  const [{ id: callId }] = await sql<{ id: number | null }[]>`select reserve_scrapfly_call(${IG_SEARCH_BUDGET}) as id`;
  if (callId == null) {
    const q = await getCreditQuota(sql);
    throw new Error(`Monthly Scrapfly limit reached (${q.used} of ${q.cap} credits). It resets on ${q.resetsOn}.`);
  }
  const url = `https://html.duckduckgo.com/html/?${new URLSearchParams({ q: query })}`;
  const r = await scrape({ url, costBudget: IG_SEARCH_BUDGET, timeoutMs: 60_000 });
  const ok = r.ok && r.targetStatus === 200;
  const error = ok ? null : r.ok ? `DuckDuckGo answered ${r.targetStatus}` : r.error;
  // Scrapfly doesn't bill failed calls; an unknown cost after success counts as the budget.
  const credits = r.cost ?? (ok ? IG_SEARCH_BUDGET : 0);
  await sql`update scrapfly_calls set credits = ${credits}, http_status = ${r.status}, error = ${error} where id = ${callId}`;

  if (!ok) {
    const [search] = await sql<IgSearch[]>`
      insert into ig_searches (category, city, area, query, status, credits, message)
      values (${cat.type}, ${opts.city}, ${area}, ${query}, 'error', ${credits}, ${`Search failed: ${String(error).slice(0, 200)}`})
      returning *`;
    await sql`update scrapfly_calls set search_id = ${search.id} where id = ${callId}`;
    return { search, recent: null };
  }

  const results = parseDdgResults(r.ok ? r.content : '');
  const [search] = await sql<IgSearch[]>`
    insert into ig_searches (category, city, area, query, status, credits, found)
    values (${cat.type}, ${opts.city}, ${area}, ${query}, 'done', ${credits}, ${results.length})
    returning *`;
  await sql`update scrapfly_calls set search_id = ${search.id} where id = ${callId}`;

  const rows: IgSearchResultRow[] = [];
  for (const p of results) {
    const base = { username: p.username, name: p.name, followers: p.followers, posts: p.posts, phone: p.phones[0] ?? null };
    const saved = await saveIgResult(sql, { id: search.id, city: opts.city, category: cat.type, label: cat.label }, p);
    const note = [saved.note, p.complete ? null : 'No follower count in the summary'].filter(Boolean).join(' · ') || null;
    rows.push({ ...base, outcome: saved.outcome, lead_id: saved.leadId, note });
  }
  const count = (o: IgSearchResultRow['outcome']) => rows.filter((x) => x.outcome === o).length;
  const [done] = await sql<IgSearch[]>`
    update ig_searches set saved = ${count('saved')}, merged = ${count('merged')}, already_had = ${count('already_had')},
      skipped = ${count('skipped')}, results = ${sql.json(rows as unknown as postgres.JSONValue)},
      message = ${results.length === 0 ? 'DuckDuckGo returned no Instagram profiles for this search. Try another area or category.' : null}
    where id = ${search.id} returning *`;
  return { search: done, recent: null };
}

/**
 * Save one Instagram result. Already an Instagram lead: refresh its numbers. Same phone (+961 form) or
 * Instagram link as an existing lead: add the Instagram details to it. Otherwise a new lead, flagged
 * when a lead in the same city has a very similar name.
 */
export async function saveIgResult(
  sql: postgres.Sql,
  search: { id: number; city: string; category: string; label: string },
  p: IgResult,
): Promise<{ outcome: 'saved' | 'merged' | 'already_had'; leadId: number; note?: string | null }> {
  // A summary that was cut short has no numbers: never overwrite known numbers with empty ones.
  const ig = {
    ig_name: p.name,
    ig_bio: p.bio,
    ig_phones: p.phones,
    ...(p.complete ? { ig_followers: p.followers, ig_following: p.following, ig_posts: p.posts } : {}),
  };
  const phone = p.phones[0] ?? null;

  const [own] = await sql<{ id: number }[]>`select id from leads where ig_username = ${p.username}`;
  if (own) {
    await sql`update leads set ${sql(ig)}, ig_seen_at = now(), updated_at = now() where id = ${own.id}`;
    return { outcome: 'already_had', leadId: own.id };
  }

  const linkPattern = `instagram\\.com/${p.username.replace(/\./g, '\\.')}/?($|[?#])`;
  const [match] = await sql<{ id: number; name: string | null }[]>`
    select id, name from leads
    where ig_username is null and (
      (${p.phones.length > 0} and (phone_norm = any(${sql.array(p.phones)}::text[])
                                   or normalize_lb_phone(confirmed_phone) = any(${sql.array(p.phones)}::text[])))
      or lower(coalesce(website, '')) ~ ${linkPattern})
    order by (city = ${search.city}) desc, id
    limit 1`;
  if (match) {
    await sql`update leads set ${sql({ ...ig, ig_username: p.username, ig_search_id: search.id })}, ig_seen_at = now(), updated_at = now(),
                phone = coalesce(phone, ${phone ? formatLbPhone(phone) : null}),
                phone_intl = coalesce(phone_intl, ${phone})
              where id = ${match.id}`;
    await sql`insert into lead_activity (lead_id, body) values (${match.id}, ${`Instagram @${p.username} added (same phone or link)`})`;
    return { outcome: 'merged', leadId: match.id, note: `Added to ${match.name ?? 'an existing lead'}` };
  }

  const name = p.name || p.username;
  const [row] = await sql<{ id: number }[]>`
    insert into leads ${sql({
      ...ig,
      ig_username: p.username,
      ig_search_id: search.id,
      name,
      phone: phone ? formatLbPhone(phone) : null,
      phone_intl: phone,
      city: search.city,
      category: search.category,
    })}
    on conflict (ig_username) do nothing
    returning id`;
  if (!row) {
    // Saved a moment ago by another search (two tabs).
    const [again] = await sql<{ id: number }[]>`select id from leads where ig_username = ${p.username}`;
    return { outcome: 'already_had', leadId: again.id };
  }
  await sql`update leads set ig_seen_at = now() where id = ${row.id}`;
  await sql`insert into lead_activity (lead_id, body) values (${row.id}, ${`Found on Instagram: @${p.username} (${search.label} in ${search.city})`})`;

  const others = await sql<{ id: number; name: string | null }[]>`
    select id, name from leads where city = ${search.city} and id <> ${row.id} and name is not null`;
  const twin = others.find((o) => similarNames(o.name, name) || similarNames(o.name, p.username));
  if (twin) {
    await sql`update leads set possible_duplicate_of = ${twin.id} where id = ${row.id}`;
    await sql`insert into lead_activity (lead_id, body) values (${row.id}, ${`Name looks like "${twin.name}" in ${search.city}. Check if it's the same shop.`})`;
    return { outcome: 'saved', leadId: row.id, note: `Looks like ${twin.name}` };
  }
  return { outcome: 'saved', leadId: row.id };
}
