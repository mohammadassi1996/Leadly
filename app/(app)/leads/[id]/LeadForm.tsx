'use client';
import { StatusIcon } from '@/components/icons';
import { useActionState, useTransition } from 'react';
import { LEAD_STATUSES } from '@/lib/constants';
import type { Lead } from '@/lib/leads';
import { saveLead, setStatus, type SaveState } from './actions';

export function StatusPicker({ id, status }: { id: number; status: string }) {
  const [pending, start] = useTransition();
  return (
    <div className="status-row" role="group" aria-label="Lead status">
      {LEAD_STATUSES.map((s) => (
        <button
          key={s}
          type="button"
          className={`status-btn ${s}${s === status ? ' on' : ''}`}
          aria-pressed={s === status}
          disabled={pending}
          onClick={() => start(() => setStatus(id, s))}
        >
          <StatusIcon status={s} />{s}
        </button>
      ))}
    </div>
  );
}

export function RepFields({ lead }: { lead: Lead }) {
  const [state, action, pending] = useActionState<SaveState, FormData>(saveLead.bind(null, lead.id), {});
  const bulky = lead.bulky_items == null ? '' : lead.bulky_items ? 'yes' : 'no';
  return (
    <form action={action} style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div className="grid2">
        <label className="stack">Contact person
          <input className="field" name="contact_person" defaultValue={lead.contact_person ?? ''} placeholder="Name, once confirmed on a call" />
        </label>
        <label className="stack">Confirmed phone
          <input className="field" name="confirmed_phone" type="tel" defaultValue={lead.confirmed_phone ?? ''} placeholder="Number they gave you" />
        </label>
        <label className="stack">Next follow-up
          <input className="field" name="follow_up_date" type="date" defaultValue={lead.follow_up_date ?? ''} />
        </label>
        <label className="stack">Estimated orders per day
          <input className="field" name="est_orders_per_day" type="number" min={0} step={1} inputMode="numeric" defaultValue={lead.est_orders_per_day ?? ''} />
        </label>
        <label className="stack">Bulky items?
          <select className="field" name="bulky_items" defaultValue={bulky}>
            <option value="">Not asked yet</option>
            <option value="no">No</option>
            <option value="yes">Yes</option>
          </select>
        </label>
      </div>
      <label className="stack">Notes
        <textarea className="field" name="notes" rows={5} defaultValue={lead.notes ?? ''} placeholder="What did they say? Current delivery setup, volume, objections..." />
      </label>
      <div className="row">
        <button className="btn primary dark" type="submit" disabled={pending}>{pending ? 'Saving…' : 'Save'}</button>
        {state.ok && !pending && <span className="saved" role="status">Saved</span>}
        {state.error && <span className="err" role="alert">{state.error}</span>}
      </div>
    </form>
  );
}
