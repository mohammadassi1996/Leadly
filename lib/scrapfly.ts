// Scrapfly web scraping API (https://scrapfly.io/docs/scrape-api/getting-started).
// The key comes from SCRAPFLY_API_KEY and is only ever sent to Scrapfly; it is never logged or stored.

export type ScrapeResult =
  | { ok: true; status: number; targetStatus: number; cost: number | null; content: string }
  | { ok: false; status: number; targetStatus: number | null; cost: number | null; error: string };

const base = () => (process.env.SCRAPFLY_URL || 'https://api.scrapfly.io').replace(/\/$/, '');

export function hasScrapflyKey() {
  return Boolean(process.env.SCRAPFLY_API_KEY);
}

/**
 * Fetch one page through Scrapfly. Plain mode (no anti-bot, datacenter proxy) costs 1 credit and is
 * enough for DuckDuckGo. costBudget makes Scrapfly refuse (and not bill) anything that would cost more.
 */
export async function scrape(opts: {
  url: string;
  costBudget: number;
  asp?: boolean;
  country?: string;
  proxyPool?: 'public_datacenter_pool' | 'public_residential_pool';
  headers?: Record<string, string>;
  timeoutMs?: number;
}): Promise<ScrapeResult> {
  const key = process.env.SCRAPFLY_API_KEY;
  if (!key) return { ok: false, status: 0, targetStatus: null, cost: null, error: 'SCRAPFLY_API_KEY is not set' };
  const params = new URLSearchParams({ key, url: opts.url, cost_budget: String(opts.costBudget) });
  if (opts.asp) params.set('asp', 'true');
  if (opts.country) params.set('country', opts.country);
  if (opts.proxyPool) params.set('proxy_pool', opts.proxyPool);
  for (const [k, v] of Object.entries(opts.headers ?? {})) params.set(`headers[${k}]`, v);
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), opts.timeoutMs ?? 170_000);
  try {
    const res = await fetch(`${base()}/scrape?${params}`, { signal: ctrl.signal, cache: 'no-store' });
    const costHeader = res.headers.get('x-scrapfly-api-cost');
    const text = await res.text();
    let data: { result?: { status_code?: number; content?: string }; message?: string; code?: string; context?: { cost?: { total?: number } } } = {};
    try {
      data = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    const ctxCost = data.context?.cost?.total;
    const cost = costHeader != null && costHeader !== '' ? Number(costHeader) : typeof ctxCost === 'number' ? ctxCost : null;
    const targetStatus = data.result?.status_code ?? null;
    if (!res.ok) {
      return { ok: false, status: res.status, targetStatus, cost, error: String(data.message || data.code || text.slice(0, 200)) };
    }
    return { ok: true, status: res.status, targetStatus: targetStatus ?? 0, cost, content: data.result?.content ?? '' };
  } catch (e) {
    const msg = e instanceof Error ? (e.name === 'AbortError' ? 'Scrapfly took too long to answer' : e.message) : String(e);
    return { ok: false, status: 0, targetStatus: null, cost: null, error: msg };
  } finally {
    clearTimeout(timer);
  }
}

/** Credits left according to Scrapfly itself (free call). Null when it can't be read. */
export async function scrapflyAccount(): Promise<{ used: number; limit: number; remaining: number } | null> {
  const key = process.env.SCRAPFLY_API_KEY;
  if (!key) return null;
  try {
    const res = await fetch(`${base()}/account?key=${encodeURIComponent(key)}`, { cache: 'no-store', signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const j = await res.json();
    const u = j?.subscription?.usage?.scrape;
    if (!u || typeof u.current !== 'number' || typeof u.limit !== 'number') return null;
    return { used: u.current, limit: u.limit, remaining: typeof u.remaining === 'number' ? u.remaining : u.limit - u.current };
  } catch {
    return null;
  }
}
