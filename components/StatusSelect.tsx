'use client';
import { useState, useTransition } from 'react';
import { LEAD_STATUSES } from '@/lib/constants';
import { setStatus } from '@/app/(app)/leads/[id]/actions';

export function StatusSelect({ id, status, name }: { id: number; status: string; name?: string | null }) {
  const [value, setValue] = useState(status);
  const [pending, start] = useTransition();
  return (
    <select
      className={`pill pill-select ${value}`}
      value={value}
      disabled={pending}
      aria-label={`Status for ${name || 'lead'}`}
      onClick={(e) => e.stopPropagation()}
      onChange={(e) => {
        const next = e.target.value;
        const prev = value;
        setValue(next);
        start(async () => {
          try {
            await setStatus(id, next);
          } catch {
            setValue(prev);
            alert('Could not change the status. Please try again.');
          }
        });
      }}
    >
      {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
    </select>
  );
}
