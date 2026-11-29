'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { Category } from '@/lib/leads';
import { formatLbPhone } from '@/lib/phone';
import type { CreditQuota, IgSearch, IgSearchResultRow } from '@/lib/instagram';

type SearchRow = IgSearch & { category_label: string | null };

const OUTCOME: Record<IgSearchResultRow['outcome'], { label: string; pill: string }> = {
  saved: { label: 'New lead', pill: 'done' },
  merged: { label: 'Added to existing', pill: 'running' },
  already_had: { label: 'Already had', pill: 'stopped' },
  skipped: { label: 'Skipped', pill: 'stopped' },
};

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const fmt = (d: string) =>
  new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Beirut' });
const compact = (n: number | null) => (n == null ? '–' : n >= 1e6 ? `${+(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}K` : n.toLocaleString());

function previewQuery(label: string, city: string, area: string) {
  return [label, 'in', city === 'Saida' ? 'Sidon' : city, area.trim() || null, 'Lebanon', 'site:instagram.com'].filter(Boolean).join(' ');
}

export function InstagramPanel(props: {
  categories: Category[];
  cities: string[];
  initialQuota: CreditQuota;
  initialSearches: SearchRow[];
  budget: number;
  keySet: boolean;
}) {
  const router = useRouter();
  const { categories, cities } = props;
  const [city, setCity] = useState(cities[0]);
  const [category, setCategory] = useState(categories[0]?.type ?? '');
  const [area, setArea] = useState('');
  const [quota, setQuota] = useState(props.initialQuota);
  const [searches, setSearches] = useState<SearchRow[]>(props.initialSearches);
  const [shownId, setShownId] = useState<number | null>(props.initialSearches[0]?.id ?? null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<IgSearch | null>(null);

  useEffect(() => setSearches(props.initialSearches), [props.initialSearches]);
  useEffect(() => setRecent(null), [city, category, area]);

  const label = categories.find((c) => c.type === category)?.label ?? '';
  const shown = searches.find((s) => s.id === shownId) ?? null;
  const canAfford = quota.remaining >= props.budget;
  const tiers: Array<['top' | 'maybe', string]> = [['top', 'Top'], ['maybe', 'Maybe']];

  async function run(force: boolean) {
    setError(null);
    setBusy(true);
    try {
      const r = await post('/api/instagram', { city, category, area, force });
      setQuota(r.quota);
      if (!r.search) {
        setRecent(r.recent);
        return;
      }
      setRecent(null);
      const row = { ...r.search, category_label: label };
      setSearches((list) => [row, ...list.filter((x) => x.id !== row.id)]);
      setShownId(row.id);
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="two-col">
        <form
          className="card pad"
          onSubmit={(e) => { e.preventDefault(); run(false); }}
          aria-label="Find on Instagram"
          style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 480 }}
        >
          <h2>Find on Instagram</h2>
          <label className="stack">Category
            <select className="field" value={category} onChange={(e) => setCategory(e.target.value)}>
              {tiers.map(([tier, name]) => (
                <optgroup key={tier} label={name}>
                  {categories.filter((c) => c.tier === tier).map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}
                </optgroup>
              ))}
            </select>
          </label>
          <label className="stack">City
            <select className="field" value={city} onChange={(e) => setCity(e.target.value)}>
              {cities.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </label>
          <label className="stack">Area <span className="muted" style={{ fontWeight: 400 }}>Optional, e.g. Achrafieh, Hamra, Mar Elias</span>
            <input className="field" type="text" value={area} maxLength={60} onChange={(e) => setArea(e.target.value)} placeholder="Whole city" />
          </label>
          <div className="box small" style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            <span className="muted">Leadly searches DuckDuckGo for:</span>
            <code style={{ fontSize: 13, color: 'var(--ink)', wordBreak: 'break-word' }}>{previewQuery(label, city, area)}</code>
            <span className="muted">
              One search costs 1 Scrapfly credit and finds about 10 shops with their followers, posts and bio. Change the area to find different shops.
            </span>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ fontWeight: 600, color: 'var(--ink-2)' }}>Scrapfly credits this month</span>
              <span className="num">{quota.used.toLocaleString()} of {quota.cap.toLocaleString()} used</span>
            </div>
            <div className={`meter${quota.used / quota.cap > 0.85 ? ' warn' : ''}`} role="img" aria-label={`${quota.used} of ${quota.cap} credits used`}>
              <div style={{ width: `${Math.min(100, (quota.used / quota.cap) * 100)}%` }} />
            </div>
            <div className="small muted">
              {quota.syncedAt
                ? `From your Scrapfly account, checked ${fmt(quota.syncedAt)}. Updated after every search.`
                : 'Counted by Leadly; it switches to your Scrapfly account\'s number after the next search.'}{' '}
              Searches stop at the limit.
            </div>
          </div>
          {!props.keySet && <div className="err" role="alert">SCRAPFLY_API_KEY is not set on the server, so Instagram search is off.</div>}
          {recent && (
            <div className="box small" role="alert" style={{ background: 'var(--warn-soft)', color: 'var(--warn-ink)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span>
                You ran this exact search on {fmt(recent.created_at)} ({recent.saved} new leads). Within 30 days it
                usually returns the same shops. Try a different area instead?
              </span>
              <span className="row">
                <button className="btn small" type="button" onClick={() => run(true)} disabled={busy}>Search again anyway</button>
                <button className="btn small" type="button" onClick={() => setRecent(null)}>Cancel</button>
              </span>
            </div>
          )}
          {error && <div className="err" role="alert">{error}</div>}
          <button className="btn primary dark" type="submit" disabled={busy || !canAfford || !props.keySet} style={{ height: 48, justifyContent: 'center' }}>
            {busy ? 'Searching…' : !canAfford ? 'Monthly limit reached' : 'Search Instagram'}
          </button>
        </form>

        <section className="card" aria-label="Instagram results" style={{ overflow: 'hidden' }}>
          <div className="row" style={{ justifyContent: 'space-between', padding: '20px 24px', borderBottom: '1px solid var(--line)' }}>
            <h2>{shown ? `${shown.category_label ?? ''} · ${shown.city}${shown.area ? ` · ${shown.area}` : ''}` : 'No Instagram search yet'}</h2>
            {shown && <span className="small muted">{fmt(shown.created_at)} · {shown.credits} credit{shown.credits === 1 ? '' : 's'}</span>}
          </div>
          {shown ? (
            <div style={{ display: 'flex', flexDirection: 'column' }}>
              <div className="grid2" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))', padding: '20px 24px' }}>
                <div><div className="small muted">Found</div><div className="big">{shown.found}</div></div>
                <div><div className="small muted">New leads</div><div className="big">{shown.saved}</div></div>
                <div><div className="small muted">Added to existing</div><div className="big">{shown.merged}</div></div>
                <div><div className="small muted">Already had</div><div className="big">{shown.already_had}</div></div>
              </div>
              {shown.message && <div className="small muted" style={{ padding: '0 24px 16px' }}>{shown.message}</div>}
              {shown.results.length > 0 && (
                <div className="table-wrap">
                  <table className="data" style={{ minWidth: 560 }}>
                    <thead><tr><th>Shop</th><th>Followers</th><th>Posts</th><th>Phone</th><th>Result</th></tr></thead>
                    <tbody>
                      {shown.results.map((r) => (
                        <tr key={r.username}>
                          <td className="name" style={{ maxWidth: 190, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {r.lead_id ? <Link href={`/leads/${r.lead_id}`}>{r.name || r.username}</Link> : (r.name || r.username)}
                            <div className="small muted">@{r.username}</div>
                          </td>
                          <td className="num">{compact(r.followers)}</td>
                          <td className="num">{compact(r.posts)}</td>
                          <td className="num" style={{ whiteSpace: 'nowrap' }}>{r.phone ? formatLbPhone(r.phone) : <span className="muted">–</span>}</td>
                          <td style={{ maxWidth: 150 }}>
                            <span className={`pill ${OUTCOME[r.outcome].pill}`}>{OUTCOME[r.outcome].label}</span>
                            {r.note && <div className="small muted">{r.note}</div>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          ) : (
            <div className="empty">Pick a category and city, then search. Results show here.</div>
          )}
          <div className="small" style={{ padding: '14px 24px', borderTop: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
            Instagram shops are saved with your Google leads. Same phone or Instagram link as a Google lead: the Instagram
            details are added to that lead. A similar name in the same city is saved and flagged for you to check.
          </div>
        </section>
      </div>

      {searches.length > 0 && (
        <section className="card" aria-label="Recent Instagram searches">
          <div style={{ padding: '20px 24px 8px' }}><h2>Recent Instagram searches</h2></div>
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 720 }}>
              <thead><tr><th>When</th><th>Search</th><th>Found</th><th>New leads</th><th>Added to existing</th><th>Credits</th><th></th></tr></thead>
              <tbody>
                {searches.map((s) => (
                  <tr key={s.id}>
                    <td>{fmt(s.created_at)}</td>
                    <td>{s.category_label} · {s.city}{s.area ? ` · ${s.area}` : ''}</td>
                    <td className="num">{s.found}</td>
                    <td className="num">{s.saved}</td>
                    <td className="num">{s.merged}</td>
                    <td className="num">{s.credits}</td>
                    <td>
                      {s.status === 'error' ? <span className="pill error" title={s.message ?? undefined}>Error</span>
                        : <button type="button" className="btn small" onClick={() => setShownId(s.id)} disabled={s.id === shownId}>Show</button>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
