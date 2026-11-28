'use server';
import { revalidatePath } from 'next/cache';
import { db } from '@/lib/db';
import { LEAD_STATUSES } from '@/lib/constants';
import { requireUser } from '@/lib/supabase/server';

export type SaveState = { ok?: boolean; error?: string; at?: number };

const text = (v: FormDataEntryValue | null, max = 2000) => {
  const s = typeof v === 'string' ? v.trim() : '';
  return s ? s.slice(0, max) : null;
};

export async function setStatus(id: number, status: string) {
  await requireUser();
  if (!(LEAD_STATUSES as readonly string[]).includes(status)) throw new Error('Unknown status');
  const sql = db();
  const [old] = await sql<{ status: string }[]>`select status from leads where id = ${id}`;
  if (!old || old.status === status) return;
  await sql`update leads set status = ${status}, updated_at = now() where id = ${id}`;
  await sql`insert into lead_activity (lead_id, body) values (${id}, ${`Status changed from ${old.status} to ${status}`})`;
  revalidatePath(`/leads/${id}`);
  revalidatePath('/');
}

export async function saveLead(id: number, _prev: SaveState, form: FormData): Promise<SaveState> {
  await requireUser();
  const orders = text(form.get('est_orders_per_day'), 10);
  const ordersNum = orders == null ? null : Number(orders);
  if (ordersNum != null && (!Number.isInteger(ordersNum) || ordersNum < 0 || ordersNum > 100000)) {
    return { error: 'Estimated orders per day must be a whole number.' };
  }
  const date = text(form.get('follow_up_date'), 10);
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: 'Follow-up date is not valid.' };
  const bulky = form.get('bulky_items');
  await db()`
    update leads set
      contact_person = ${text(form.get('contact_person'), 200)},
      confirmed_phone = ${text(form.get('confirmed_phone'), 50)},
      follow_up_date = ${date},
      notes = ${text(form.get('notes'), 10000)},
      bulky_items = ${bulky === 'yes' ? true : bulky === 'no' ? false : null},
      est_orders_per_day = ${ordersNum},
      updated_at = now()
    where id = ${id}`;
  revalidatePath(`/leads/${id}`);
  revalidatePath('/');
  return { ok: true, at: Date.now() };
}
