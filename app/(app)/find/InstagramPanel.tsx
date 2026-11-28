'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import type { Category } from '@/lib/leads';
import type { CreditQuota, IgSearch } from '@/lib/instagram';

type SearchRow = IgSearch & { category_label: string | null };

const STATUS_LABEL: Record<IgSearch['status'], string> = {
  running: 'Running',
  paused_quota: 'Paused: monthly limit',
  done: 'Done',
  stopped: 'Stopped',
  error: 'Error',
};

const OUTCOME: Record<string, string> = {
  saved: 'new lead',
  merged: 'added to an existing lead',
  not_shop: 'skipped',
  failed: 'failed',
};

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

const fmt = (d: string) =>
  new Date(d).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Beirut' });

export function InstagramPanel(props: {
  categories: Category[];
  cities: string[];
  initialQuota: CreditQuota;
  initialSearches: SearchRow[];
  profileBudget: number;
  keySet: boolean;
}) {
  const router = useRouter();
  const { categories, cities } = props;
  const labelOf = (t: string | null) => categories.find((c) => c.type === t)?.label ?? t ?? '';
  const [city, setCity] = useState(cities[0]);
  const [category, setCategory] = useState(categories[0]?.type ?? '');
  const [quota, setQuota] = useState(props.initialQuota);
  const [searches, setSearches] = useState<SearchRow[]>(props.initialSearches);
  const [runningId, setRunningId] = useState<number | null>(null);
  const [focusId, setFocusId] = useState<number | null>(null);
  const [log, setLog] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [recent, setRecent] = useState<IgSearch | null>(null);
  const stopRef = useRef(false);

  useEffect(() => setSearches(props.initialSearches), [props.initialSearches]);
  useEffect(() => setRecent(null), [city, category]);

  const current =
    searches.find((s) => s.id === (runningId ?? focusId)) ?? searches.find((s) => ['running', 'paused_quota', 'error'].includes(s.status));
  const addLog = (t: string) => setLog((l) => [t, ...l].slice(0, 200));
  const upsert = (s: IgSearch) =>
    setSearches((list) => {
      const row = { ...s, category_label: labelOf(s.category) };
      return list.some((x) => x.id === s.id) ? list.map((x) => (x.id === s.id ? row : x)) : [row, ...list];
    });

  async function loop(id: number) {
    setRunningId(id);
    setFocusId(id);
    stopRef.current = false;
    setError(null);
    try {
      for (;;) {
        if (stopRef.current) {
          const r = await post(`/api/instagram/${id}`, { action: 'stop' });
          upsert(r.search);
          addLog('Stopped. Resume any time; profiles already checked are never paid for again.');
          break;
        }
        const r = await post(`/api/instagram/${id}/step`);
        upsert(r.search);
        setQuota(r.quota);
        const ev = r.event;
        if (ev?.kind === 'google') {
          addLog(`Google page ${ev.page}: ${ev.found} profiles, ${ev.fresh} new to this search (${ev.credits} credits)`);
        } else if (ev?.kind === 'profile') {
          addLog(`@${ev.username}: ${OUTCOME[ev.outcome] ?? ev.outcome}${ev.reason ? ` (${ev.reason})` : ''} · ${ev.credits} credits`);
        }
        if (r.search.status !== 'running') {
          if (r.search.status === 'done') addLog(`Done: ${r.search.saved} new leads, ${r.search.merged} added to existing leads.`);
          break;
        }
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setRunningId(null);
      router.refresh();
    }
  }

  async function start(force: boolean) {
    setError(null);
    try {
      const r = await post('/api/instagram', { city, category, force });
      setQuota(r.quota);
      if (!r.search) {
        setRecent(r.recent);
        return;
      }
      setRecent(null);
      upsert(r.search);
      setLog([]);
      addLog(`Started: "${r.search.query}"`);
      loop(r.search.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function resume(id: number) {
    try {
      const r = await post(`/api/instagram/${id}`, { action: 'resume' });
      upsert(r.search);
      addLog('Resumed.');
      loop(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  const usedPct = Math.min(100, (quota.used / quota.cap) * 100);
  const busy = runningId !== null;
  const canAfford = quota.remaining >= props.profileBudget;
  const tiers: Array<['top' | 'maybe', string]> = [['top', 'Top'], ['maybe', 'Maybe']];
  const term = categories.find((c) => c.type === category)?.label ?? '';

  return (
    <>
      <div className="two-col">
        <form
          className="card pad"
          onSubmit={(e) => { e.preventDefault(); start(false); }}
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
          <div className="box small muted">
            Leadly searches Google for Instagram profiles of {term.toLowerCase() || 'this category'} shops in {city} (up to 100),
            skips any it already has, then reads each new profile: followers, posts, last post, bio, phone and email.
            Each profile costs up to {props.profileBudget} Scrapfly credits. Private, personal and empty profiles are skipped.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ fontWeight: 600, color: 'var(--ink-2)' }}>Scrapfly credits this month</span>
              <span className="num">{quota.used.toLocaleString()} of {quota.cap.toLocaleString()} used</span>
            </div>
            <div className={`meter${usedPct > 85 ? ' warn' : ''}`} role="img" aria-label={`${quota.used} of ${quota.cap} credits used`}>
              <div style={{ width: `${usedPct}%` }} />
            </div>
            <div className="small muted">Hard limit, counted by Leadly before every request. Searches pause at the limit; the count resets on {quota.resetsOn}.</div>
          </div>
          {!props.keySet && <div className="err" role="alert">SCRAPFLY_API_KEY is not set on the server, so Instagram search is off.</div>}
          {recent && (
            <div className="box small" role="alert" style={{ background: 'var(--warn-soft)', color: 'var(--warn-ink)', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <span>
                You already searched &ldquo;{recent.term}&rdquo; in {recent.city} on {fmt(recent.created_at)} ({recent.saved} new leads).
                Google usually returns the same profiles within 30 days, so a new search will mostly find shops you already have.
              </span>
              <span className="row">
                <button className="btn small" type="button" onClick={() => start(true)} disabled={busy}>Search again anyway</button>
                <button className="btn small" type="button" onClick={() => setRecent(null)}>Cancel</button>
              </span>
            </div>
          )}
          {error && <div className="err" role="alert">{error}</div>}
          <button className="btn primary dark" type="submit" disabled={busy || !canAfford || !props.keySet} style={{ height: 48, justifyContent: 'center' }}>
            {!canAfford ? 'Monthly limit reached' : 'Search Instagram'}
          </button>
        </form>

        <section className="card" aria-label="Instagram search progress" style={{ overflow: 'hidden' }}>
          <div className="row" style={{ justifyContent: 'space-between', padding: '20px 24px', borderBottom: '1px solid var(--line)' }}>
            <h2>{current ? `${current.category_label ?? current.term} · ${current.city}` : 'No Instagram search running'}</h2>
            {current && <span className={`pill ${current.status}`}>{busy && current.id === runningId ? 'Running' : STATUS_LABEL[current.status]}</span>}
          </div>
          {current ? (
            <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="grid2" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }}>
                <div><div className="small muted">Profiles found</div><div className="big">{current.found}</div></div>
                <div><div className="small muted">New leads</div><div className="big">{current.saved}</div></div>
                <div><div className="small muted">Added to existing</div><div className="big">{current.merged}</div></div>
                <div><div className="small muted">Credits used</div><div className="big">{current.credits_used}</div></div>
              </div>
              <div className="small muted">
                {current.already_had} already in Leadly (free) · {current.not_shop} not shops · {current.failed} failed ·{' '}
                {Math.max(0, current.found - current.already_had - current.checked)} left to check
              </div>
              {current.found > 0 && (
                <div className="meter">
                  <div style={{ width: `${Math.min(100, ((current.already_had + current.checked) / current.found) * 100)}%` }} />
                </div>
              )}
              {current.message && <div className="small muted">{current.message}</div>}
              <div className="row">
                {busy && current.id === runningId && (
                  <button className="btn" type="button" onClick={() => (stopRef.current = true)}>Stop after this profile</button>
                )}
                {!busy && ['paused_quota', 'error', 'running', 'stopped'].includes(current.status) && (
                  <button className="btn primary dark" type="button" onClick={() => resume(current.id)} disabled={!canAfford || !props.keySet}>
                    Resume
                  </button>
                )}
                {(current.saved > 0 || current.merged > 0) && <Link className="btn" href="/?source=instagram">See Instagram leads</Link>}
              </div>
              {log.length > 0 && (
                <div className="log" aria-live="polite">
                  {log.map((l, i) => <div key={log.length - i}>{l}</div>)}
                </div>
              )}
            </div>
          ) : (
            <div className="empty">Start a search to see live progress here.</div>
          )}
          <div className="small" style={{ padding: '14px 24px', borderTop: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
            A profile with the same phone number or Instagram link as an existing lead is added to that lead. A shop with
            a similar name in the same city is saved and flagged for you to check. Keep this tab open while a search runs.
          </div>
        </section>
      </div>

      {searches.length > 0 && (
        <section className="card" aria-label="Recent Instagram searches">
          <div style={{ padding: '20px 24px 8px' }}><h2>Recent Instagram searches</h2></div>
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 720 }}>
              <thead><tr><th>Started</th><th>Search</th><th>Found</th><th>New leads</th><th>Added to existing</th><th>Credits</th><th>Status</th></tr></thead>
              <tbody>
                {searches.map((s) => (
                  <tr key={s.id}>
                    <td>{fmt(s.created_at)}</td>
                    <td>{s.category_label ?? s.term} · {s.city}</td>
                    <td className="num">{s.found}</td>
                    <td className="num">{s.saved}</td>
                    <td className="num">{s.merged}</td>
                    <td className="num">{s.credits_used}</td>
                    <td><span className={`pill ${s.status}`}>{STATUS_LABEL[s.status]}</span></td>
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
