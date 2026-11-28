'use client';
import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { Category } from '@/lib/leads';
import type { ChecklistRow, Quota, Sweep } from '@/lib/sweep';

type SweepRow = Sweep & { category_label: string };
type LogLine = { at: number; text: string };

const STATUS_LABEL: Record<Sweep['status'], string> = {
  running: 'Running',
  paused_quota: 'Paused: monthly limit',
  done: 'Done',
  covered: 'City fully searched',
  stopped: 'Stopped',
  error: 'Error',
};

async function post(url: string, body?: unknown) {
  const res = await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
  return data;
}

export function SweepPanel(props: {
  categories: Category[];
  cities: string[];
  baseByCity: Record<string, number>;
  initialQuota: Quota;
  initialSweeps: SweepRow[];
  checklist: ChecklistRow[];
}) {
  const router = useRouter();
  const { categories, cities } = props;
  const labelOf = (t: string) => categories.find((c) => c.type === t)?.label ?? t;
  const [city, setCity] = useState(cities[0]);
  const [category, setCategory] = useState(categories[0]?.type ?? '');
  const [target, setTarget] = useState(100);
  const [quota, setQuota] = useState(props.initialQuota);
  const [sweeps, setSweeps] = useState<SweepRow[]>(props.initialSweeps);
  const [runningId, setRunningId] = useState<number | null>(null);
  // The sweep shown in the progress panel: the one started or resumed in this tab, else any unfinished one.
  const [focusId, setFocusId] = useState<number | null>(null);
  const [log, setLog] = useState<LogLine[]>([]);
  const [error, setError] = useState<string | null>(null);
  const stopRef = useRef(false);

  useEffect(() => setSweeps(props.initialSweeps), [props.initialSweeps]);

  const current = sweeps.find((s) => s.id === (runningId ?? focusId)) ?? sweeps.find((s) => ['running', 'paused_quota', 'error'].includes(s.status));
  const addLog = (text: string) => setLog((l) => [{ at: Date.now(), text }, ...l].slice(0, 200));
  const upsert = (s: Sweep) =>
    setSweeps((list) => {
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
          const r = await post(`/api/sweeps/${id}`, { action: 'stop' });
          upsert(r.sweep);
          addLog('Stopped. Start again any time and it picks up from the next square.');
          break;
        }
        const r = await post(`/api/sweeps/${id}/step`);
        upsert(r.sweep);
        setQuota(r.quota);
        if (r.square) {
          const sq = r.square;
          addLog(
            `Square ${sq.code}: ${sq.results} places, ${sq.newLeads} new` + (sq.split ? ' · hit the 60 cap, split into 4 smaller squares' : ''),
          );
        }
        if (r.sweep.status !== 'running') {
          if (r.sweep.status === 'done') addLog(`Done: ${r.sweep.new_leads} new leads.`);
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

  async function start(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    try {
      const r = await post('/api/sweeps', { city, category, target });
      upsert(r.sweep);
      setQuota(r.quota);
      setLog([]);
      addLog(`Started: ${labelOf(category)} in ${city}, looking for ${target} new leads.`);
      loop(r.sweep.id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  async function resume(id: number) {
    try {
      const r = await post(`/api/sweeps/${id}`, { action: 'resume' });
      upsert(r.sweep);
      addLog('Resumed.');
      loop(id);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    }
  }

  // Checklist lookup: city|category -> progress
  const check = new Map(props.checklist.map((r) => [`${r.city}|${r.category}`, r]));
  const usedPct = Math.min(100, (quota.used / quota.cap) * 100);
  const busy = runningId !== null;
  const tiers: Array<['top' | 'maybe', string]> = [['top', 'Top'], ['maybe', 'Maybe']];

  return (
    <>
      <div className="two-col">
        <form className="card pad" onSubmit={start} aria-label="New sweep" style={{ display: 'flex', flexDirection: 'column', gap: 18, maxWidth: 480 }}>
          <h2>New sweep</h2>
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
              {cities.map((c) => <option key={c} value={c}>{c} ({props.baseByCity[c] ?? 0} squares)</option>)}
            </select>
          </label>
          <label className="stack">New leads to find
            <input className="field" type="number" min={1} max={5000} step={1} value={target} onChange={(e) => setTarget(Math.max(1, Number(e.target.value) || 1))} />
          </label>
          <div className="box small muted">
            Each square costs 1 to 3 Google calls and returns up to 60 places. The sweep stops when it has found this many
            new leads, when every square is searched, or when the monthly limit is reached.
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div className="row" style={{ justifyContent: 'space-between', fontSize: 13 }}>
              <span style={{ fontWeight: 600, color: 'var(--ink-2)' }}>Google calls this month</span>
              <span className="num">{quota.used.toLocaleString()} of {quota.cap.toLocaleString()} used</span>
            </div>
            <div className={`meter${usedPct > 85 ? ' warn' : ''}`} role="img" aria-label={`${quota.used} of ${quota.cap} calls used`}>
              <div style={{ width: `${usedPct}%` }} />
            </div>
            <div className="small muted">Hard limit, counted by Leadly before every call. Sweeps pause at the limit; the count resets on {quota.resetsOn}.</div>
          </div>
          {error && <div className="err" role="alert">{error}</div>}
          <button className="btn primary dark" type="submit" disabled={busy || quota.remaining < 3} style={{ height: 48, justifyContent: 'center' }}>
            {quota.remaining < 3 ? 'Monthly limit reached' : 'Start sweep'}
          </button>
        </form>

        <section className="card" aria-label="Sweep progress" style={{ overflow: 'hidden' }}>
          <div className="row" style={{ justifyContent: 'space-between', padding: '20px 24px', borderBottom: '1px solid var(--line)' }}>
            <h2>{current ? `${current.category_label} · ${current.city}` : 'No sweep running'}</h2>
            {current && <span className={`pill ${current.status}`}>{busy && current.id === runningId ? 'Running' : STATUS_LABEL[current.status]}</span>}
          </div>
          {current ? (
            <div style={{ padding: '20px 24px', display: 'flex', flexDirection: 'column', gap: 16 }}>
              <div className="grid2" style={{ gridTemplateColumns: 'repeat(4, minmax(0,1fr))' }}>
                <div><div className="small muted">New leads</div><div className="big">{current.new_leads} <span className="small muted">of {current.target_leads}</span></div></div>
                <div><div className="small muted">Already had</div><div className="big">{current.duplicates}</div></div>
                <div><div className="small muted">Squares searched</div><div className="big">{current.squares_done}</div></div>
                <div><div className="small muted">Google calls</div><div className="big">{current.calls_used}</div></div>
              </div>
              <div className="meter"><div style={{ width: `${Math.min(100, (current.new_leads / current.target_leads) * 100)}%` }} /></div>
              {current.message && <div className="small muted">{current.message}</div>}
              <div className="row">
                {busy && current.id === runningId && (
                  <button className="btn" type="button" onClick={() => (stopRef.current = true)}>Stop after this square</button>
                )}
                {!busy && ['paused_quota', 'error', 'running'].includes(current.status) && (
                  <button className="btn primary dark" type="button" onClick={() => resume(current.id)} disabled={current.status === 'paused_quota' && quota.remaining < 3}>
                    Resume
                  </button>
                )}
              </div>
              {log.length > 0 && (
                <div className="log" aria-live="polite">
                  {log.map((l) => <div key={l.at + l.text}>{l.text}</div>)}
                </div>
              )}
            </div>
          ) : (
            <div className="empty">Start a sweep to see live progress here.</div>
          )}
          <div className="small" style={{ padding: '14px 24px', borderTop: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--ink-2)' }}>
            Google returns at most 60 places per search. When a square hits 60, Leadly cuts it into 4 smaller squares and
            searches each one later, until every square comes back under 60. Keep this tab open while a sweep runs.
          </div>
        </section>
      </div>

      <section className="card" aria-label="Coverage checklist">
        <div style={{ padding: '20px 24px 8px' }}>
          <h2>Coverage checklist</h2>
          <p className="sub small">Squares searched per city and category. Click a cell to set up a sweep for it.</p>
        </div>
        <div className="table-wrap">
          <table className="checklist">
            <thead>
              <tr><th>Category</th>{cities.map((c) => <th key={c}>{c}</th>)}</tr>
            </thead>
            <tbody>
              {tiers.map(([tier, name]) => [
                <tr key={tier}><td colSpan={cities.length + 1} className="tier">{name}</td></tr>,
                ...categories.filter((c) => c.tier === tier).map((c) => (
                  <tr key={c.type}>
                    <td>{c.label}</td>
                    {cities.map((ct) => {
                      const r = check.get(`${ct}|${c.type}`);
                      const covered = r && r.pending === 0;
                      return (
                        <td key={ct} className="cell">
                          <button
                            type="button"
                            onClick={() => { setCity(ct); setCategory(c.type); window.scrollTo({ top: 0, behavior: 'smooth' }); }}
                            style={{ background: 'none', border: 0, padding: 0, cursor: 'pointer', textAlign: 'left', minHeight: 32 }}
                            aria-label={`Set up ${c.label} in ${ct}`}
                          >
                            {!r ? (
                              <span className="muted">Not started</span>
                            ) : (
                              <>
                                <span className="bar"><span style={{ width: `${r.total ? (r.done / r.total) * 100 : 0}%` }} /></span>
                                {covered ? <strong style={{ color: 'var(--ok-ink)' }}>Covered</strong> : `${r.done}/${r.total}`}
                                <span className="muted"> · {r.leads} leads</span>
                              </>
                            )}
                          </button>
                        </td>
                      );
                    })}
                  </tr>
                )),
              ])}
            </tbody>
          </table>
        </div>
      </section>

      {sweeps.length > 0 && (
        <section className="card" aria-label="Recent sweeps">
          <div style={{ padding: '20px 24px 8px' }}><h2>Recent sweeps</h2></div>
          <div className="table-wrap">
            <table className="data" style={{ minWidth: 640 }}>
              <thead><tr><th>Started</th><th>Sweep</th><th>New leads</th><th>Calls</th><th>Status</th></tr></thead>
              <tbody>
                {sweeps.map((s) => (
                  <tr key={s.id}>
                    <td>{new Date(s.created_at).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Beirut' })}</td>
                    <td>{s.category_label} · {s.city}</td>
                    <td className="num">{s.new_leads} / {s.target_leads}</td>
                    <td className="num">{s.calls_used}</td>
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
