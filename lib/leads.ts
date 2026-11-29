import { db } from './db';
import { LEAD_STATUSES, type LeadStatus } from './constants';

export type Lead = {
  id: number;
  place_id: string | null;
  name: string | null;
  primary_type: string | null;
  types: string[];
  phone: string | null;
  phone_intl: string | null;
  website: string | null;
  address: string | null;
  lat: number | null;
  lng: number | null;
  business_status: string | null;
  rating: string | null;
  reviews: number | null;
  maps_url: string | null;
  city: string | null;
  category: string | null;
  category_label?: string | null;
  first_seen_at: string;
  last_seen_at: string;
  status: LeadStatus;
  contact_person: string | null;
  confirmed_phone: string | null;
  follow_up_date: string | null;
  notes: string | null;
  bulky_items: boolean | null;
  est_orders_per_day: number | null;
  updated_at: string;
  ig_username: string | null;
  ig_name: string | null;
  ig_followers: number | null;
  ig_following: number | null;
  ig_posts: number | null;
  ig_bio: string | null;
  ig_phones: string[];
  ig_seen_at: string | null;
  possible_duplicate_of: number | null;
};

/** Where a lead came from: Google Maps, Instagram, or both (merged on phone or link). */
export function leadSource(l: Pick<Lead, 'place_id' | 'ig_username'>): 'Google' | 'Instagram' | 'Both' {
  if (l.place_id && l.ig_username) return 'Both';
  return l.ig_username ? 'Instagram' : 'Google';
}

export function compactCount(n: number | null | undefined): string {
  if (n == null) return '';
  if (n >= 1e6) return `${+(n / 1e6).toFixed(1)}M`;
  if (n >= 1e4) return `${Math.round(n / 1e3)}K`;
  return n.toLocaleString('en-US');
}

export type Category = { type: string; label: string; tier: 'top' | 'maybe'; sort: number };

export async function getCategories(): Promise<Category[]> {
  return db()<Category[]>`select type, label, tier, sort from categories order by sort`;
}

export type LeadFilters = {
  q?: string; city?: string; category?: string; status?: string; phone?: boolean; website?: boolean;
  source?: string; minFollowers?: number; page?: number;
};
export const PAGE_SIZE = 50;

export async function listLeads(f: LeadFilters) {
  const sql = db();
  const conds = [sql`true`];
  if (f.q) {
    const like = `%${f.q.replace(/[%_\\]/g, (m) => '\\' + m)}%`;
    conds.push(sql`(l.name ilike ${like} or l.phone ilike ${like} or l.confirmed_phone ilike ${like} or l.address ilike ${like} or l.contact_person ilike ${like} or l.ig_username ilike ${like})`);
  }
  if (f.city) conds.push(sql`l.city = ${f.city}`);
  if (f.category) conds.push(sql`l.category = ${f.category}`);
  if (f.status && (LEAD_STATUSES as readonly string[]).includes(f.status)) conds.push(sql`l.status = ${f.status}`);
  if (f.phone) conds.push(sql`(l.phone is not null or l.confirmed_phone is not null)`);
  if (f.website) conds.push(sql`l.website is not null`);
  if (f.source === 'google') conds.push(sql`l.place_id is not null`);
  if (f.source === 'instagram') conds.push(sql`l.ig_username is not null`);
  if (f.minFollowers && f.minFollowers > 0) conds.push(sql`l.ig_followers >= ${f.minFollowers}`);
  const where = conds.reduce((a, b) => sql`${a} and ${b}`);
  const page = Math.max(1, f.page ?? 1);
  const rows = await sql<(Lead & { total: number })[]>`
    select l.*, c.label as category_label, count(*) over ()::int as total
    from leads l left join categories c on c.type = l.category
    where ${where}
    order by l.first_seen_at desc, l.id desc
    limit ${PAGE_SIZE} offset ${(page - 1) * PAGE_SIZE}`;
  return { rows, total: rows[0]?.total ?? (page > 1 ? -1 : 0), page };
}

export async function leadTotals() {
  const [r] = await db()<{ total: number; phone: number; website: number; contacted: number; accepted: number }[]>`
    select count(*)::int as total,
      count(*) filter (where phone is not null)::int as phone,
      count(*) filter (where website is not null)::int as website,
      count(*) filter (where status <> 'New')::int as contacted,
      count(*) filter (where status = 'Accepted')::int as accepted
    from leads`;
  return r;
}

export async function getLead(id: number) {
  const sql = db();
  const [lead] = await sql<Lead[]>`
    select l.*, c.label as category_label from leads l left join categories c on c.type = l.category where l.id = ${id}`;
  if (!lead) return null;
  const activity = await sql<{ id: number; at: string; body: string }[]>`
    select id, at, body from lead_activity where lead_id = ${id} order by at desc, id desc limit 50`;
  return { lead, activity };
}

/** wa.me wants digits only with the country code. */
export function whatsappUrl(phone: string | null | undefined): string | null {
  if (!phone) return null;
  let d = phone.replace(/[^\d+]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  else if (d.startsWith('00')) d = d.slice(2);
  else if (d.startsWith('961')) { /* already international */ }
  else d = '961' + d.replace(/^0/, '');
  return d.length >= 9 ? `https://wa.me/${d}` : null;
}

export function telUrl(phone: string | null | undefined): string | null {
  if (!phone) return null;
  return `tel:${phone.replace(/[^\d+]/g, '')}`;
}

export function shortArea(address: string | null): string {
  if (!address) return '';
  const parts = address.split(',').map((s) => s.trim()).filter(Boolean);
  // Drop the country and plus-codes; keep the most specific one or two parts.
  const useful = parts.filter((p) => !/^lebanon$/i.test(p) && !/^[A-Z0-9]{4}\+[A-Z0-9]{2,}/.test(p));
  return useful.slice(-2).join(', ');
}
