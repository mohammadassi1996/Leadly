import Link from 'next/link';
import { CITIES, LEAD_STATUSES } from '@/lib/constants';
import { PAGE_SIZE, compactCount, getCategories, leadSource, leadTotals, listLeads, shortArea } from '@/lib/leads';
import { StatusSelect } from '@/components/StatusSelect';

type SP = Promise<Record<string, string | string[] | undefined>>;
const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v) || undefined;

export default async function LeadsPage({ searchParams }: { searchParams: SP }) {
  const sp = await searchParams;
  const filters = {
    q: one(sp.q)?.trim(),
    city: one(sp.city),
    category: one(sp.category),
    status: one(sp.status),
    phone: one(sp.phone) === '1',
    website: one(sp.website) === '1',
    source: ['google', 'instagram'].includes(one(sp.source) ?? '') ? one(sp.source) : undefined,
    minFollowers: Number(one(sp.minFollowers)) || undefined,
    page: Number(one(sp.page)) || 1,
  };
  const [{ rows, total, page }, totals, categories] = await Promise.all([listLeads(filters), leadTotals(), getCategories()]);
  const pct = (n: number) => (totals.total ? `${Math.round((n / totals.total) * 100)}%` : '–');
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const qs = (p: number) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries(filters)) if (v && k !== 'page') u.set(k, v === true ? '1' : String(v));
    u.set('page', String(p));
    return `/?${u}`;
  };

  return (
    <>
      <header className="page-head">
        <div>
          <h1>Leads</h1>
          <p className="sub">Every business found on Google Maps and Instagram, in one list. Call, WhatsApp, or mark progress.</p>
        </div>
        <div className="row">
          <button type="button" className="btn" aria-disabled="true" title="Coming soon" disabled>Export to Excel</button>
          <Link href="/find" className="btn primary dark">+ New sweep</Link>
        </div>
      </header>

      <section className="stats" aria-label="Totals">
        <div className="card stat"><div className="k">Leads found</div><div className="v">{totals.total.toLocaleString()}</div><div className="n">from all sweeps</div></div>
        <div className="card stat"><div className="k">With a phone number</div><div className="v">{totals.phone.toLocaleString()}</div><div className="n">{pct(totals.phone)} callable</div></div>
        <div className="card stat"><div className="k">With a website</div><div className="v">{totals.website.toLocaleString()}</div><div className="n">{pct(totals.website)}</div></div>
        <div className="card stat"><div className="k">Contacted</div><div className="v">{totals.contacted.toLocaleString()}</div><div className="n">{totals.accepted} accepted</div></div>
      </section>

      <form className="filters" aria-label="Filters" method="get">
        <input className="field grow" style={{ flex: "0.5 1 0", minWidth: 200 }} type="search" name="q" defaultValue={filters.q} placeholder="Search name, phone, street or contact" aria-label="Search leads" />
        <select className="field" name="city" defaultValue={filters.city ?? ''} aria-label="City">
          <option value="">All cities</option>
          {CITIES.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
        <select className="field" name="category" defaultValue={filters.category ?? ''} aria-label="Category">
          <option value="">All categories</option>
          {categories.map((c) => <option key={c.type} value={c.type}>{c.label}</option>)}
        </select>
        <select className="field" name="status" defaultValue={filters.status ?? ''} aria-label="Status">
          <option value="">All statuses</option>
          {LEAD_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="field" name="source" defaultValue={filters.source ?? ''} aria-label="Source">
          <option value="">All sources</option>
          <option value="google">Google Maps</option>
          <option value="instagram">Instagram</option>
        </select>
        <select className="field" name="minFollowers" defaultValue={filters.minFollowers ? String(filters.minFollowers) : ''} aria-label="Instagram followers">
          <option value="">Any followers</option>
          {[500, 1000, 5000, 10000, 50000].map((n) => <option key={n} value={n}>{compactCount(n).replace(/,000$/, 'K')}+ followers</option>)}
        </select>
        <label className="check"><input type="checkbox" name="phone" value="1" defaultChecked={filters.phone} />Has phone</label>
        <label className="check"><input type="checkbox" name="website" value="1" defaultChecked={filters.website} />Has website</label>
        <button className="btn primary dark" type="submit">Apply</button>
        {(filters.q || filters.city || filters.category || filters.status || filters.phone || filters.website || filters.source || filters.minFollowers) && <Link href="/" className="small">Clear</Link>}
      </form>

      <div className="card">
        <div className="table-wrap">
          <table className="data">
            <thead>
              <tr>
                <th style={{ width: 200, minWidth: 200 }}>Business</th><th style={{ width: 175 }}>Category</th><th style={{ width: 125 }}>City</th><th style={{ width: 250 }}>Website</th><th style={{ width: 125 }}>Phone</th><th style={{ width: 125 }}>Rating</th><th style={{ width: 150 }}>Source</th><th>Status</th><th>Area</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((l) => {
                const phone = l.confirmed_phone || l.phone;
                return (
                  <tr key={l.id}>
                    <td className="name"><Link href={`/leads/${l.id}`}>{l.name || 'Unnamed'}</Link></td>
                    <td title={l.category_label ?? undefined} style={{ maxWidth: 175, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.category_label}</td>
                    <td>{l.city}</td>
                    <td style={{ maxWidth: 250, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{l.website ? <a href={l.website} target="_blank" rel="noreferrer" title={l.website}>{l.website.replace(/^https?:\/\/(www\.)?/, '').split(/[/?#]/)[0]}</a> : l.ig_username ? <a href={`https://www.instagram.com/${l.ig_username}/`} target="_blank" rel="noreferrer">instagram.com/{l.ig_username}</a> : <span className="muted">–</span>}</td>
                    <td className="num" style={{ maxWidth: 125, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={phone || undefined}>{phone || <span className="muted">–</span>}</td>
                    <td>{l.rating ? `${l.rating}${l.reviews ? ` (${l.reviews})` : ''}` : <span className="muted">–</span>}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      {leadSource(l) === 'Both' ? 'Google + IG' : leadSource(l)}
                      {l.ig_followers != null && <span className="muted small"> · {compactCount(l.ig_followers)}</span>}
                      {l.possible_duplicate_of && <span className="pill Pending" style={{ marginLeft: 6 }} title="Similar name to another lead in this city">Check</span>}
                    </td>
                    <td><StatusSelect id={l.id} status={l.status} name={l.name} /></td>
                    <td>{shortArea(l.address) || <span className="muted">–</span>}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {rows.length === 0 && (
            <div className="empty">
              {totals.total === 0 ? <>No leads yet. <Link href="/find">Start a sweep</Link> to find some.</> : 'No leads match these filters.'}
            </div>
          )}
        </div>
        {total > PAGE_SIZE && (
          <div className="pager">
            <span className="muted small">{total.toLocaleString()} leads · page {page} of {pages}</span>
            <span className="row">
              {page > 1 && <Link className="btn small" href={qs(page - 1)}>Previous</Link>}
              {page < pages && <Link className="btn small" href={qs(page + 1)}>Next</Link>}
            </span>
          </div>
        )}
      </div>
    </>
  );
}
