import Link from 'next/link';
import { notFound } from 'next/navigation';
import { getLead, shortArea, telUrl, whatsappUrl } from '@/lib/leads';
import { ChatIcon, PhoneIcon } from '@/components/icons';
import { RepFields, StatusPicker } from './LeadForm';

const fmtDate = (d: string) => new Date(d).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Beirut' });
const OPEN: Record<string, string> = { OPERATIONAL: 'Open', CLOSED_TEMPORARILY: 'Temporarily closed', CLOSED_PERMANENTLY: 'Permanently closed' };

export default async function LeadPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const n = Number(id);
  if (!Number.isInteger(n)) notFound();
  const data = await getLead(n);
  if (!data) notFound();
  const { lead, activity } = data;
  const phone = lead.confirmed_phone || lead.phone;
  const tel = telUrl(phone);
  const wa = whatsappUrl(lead.confirmed_phone || lead.phone_intl || lead.phone);

  return (
    <>
      <Link href="/" style={{ fontWeight: 500, textDecoration: 'none' }}>← All leads</Link>
      <header className="page-head">
        <div>
          <h1>{lead.name || 'Unnamed business'}</h1>
          <p className="sub">{[lead.category_label, shortArea(lead.address), lead.city].filter(Boolean).join(' · ')}</p>
        </div>
        <div className="row">
          {tel && <a className="btn primary dark" href={tel}><PhoneIcon />Call {phone}</a>}
          {wa && <a className="btn" href={wa} target="_blank" rel="noreferrer"><ChatIcon />WhatsApp</a>}
        </div>
      </header>

      <section className="card pad" aria-label="Status" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
        <h2 style={{ fontSize: 13, color: 'var(--ink-2)' }}>Status</h2>
        <StatusPicker id={lead.id} status={lead.status} />
      </section>

      <div className="two-col">
        <section className="card pad" aria-label="From Google Maps" style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2>Business details</h2>
            <span className="pill New">From Google · updated {fmtDate(lead.last_seen_at)}</span>
          </div>
          <dl className="facts">
            <dt>Phone</dt><dd className="num">{[lead.phone, lead.phone_intl].filter(Boolean).join(' · ') || <span className="muted">None listed</span>}</dd>
            <dt>Address</dt><dd>{lead.address || <span className="muted">None listed</span>}</dd>
            <dt>Category</dt><dd>{lead.category_label}{lead.primary_type && lead.primary_type !== lead.category ? <span className="muted"> (Google: {lead.primary_type.replace(/_/g, ' ')})</span> : null}</dd>
            <dt>Rating</dt><dd>{lead.rating ? `${lead.rating} from ${lead.reviews ?? 0} reviews` : <span className="muted">No rating</span>}</dd>
            <dt>Website</dt><dd>{lead.website ? <a href={lead.website} target="_blank" rel="noreferrer">{lead.website.replace(/^https?:\/\/(www\.)?/, '').replace(/\/$/, '')}</a> : <span className="muted">None listed</span>}</dd>
            <dt>Open status</dt><dd>{(lead.business_status && OPEN[lead.business_status]) || <span className="muted">Unknown</span>}</dd>
            <dt>First found</dt><dd>{fmtDate(lead.first_seen_at)}</dd>
          </dl>
          {lead.maps_url && <a href={lead.maps_url} target="_blank" rel="noreferrer" style={{ fontWeight: 500 }}>Open in Google Maps ↗</a>}
          <p className="small muted" style={{ margin: 0, paddingTop: 12, borderTop: '1px solid var(--line-soft)' }}>
            Saved from the last sweep. A later sweep refreshes these details by place ID and never touches your notes.
          </p>
        </section>

        <section className="card pad" aria-label="Your notes" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
          <h2>Your notes</h2>
          <RepFields lead={lead} />
          <div className="activity">
            <h2 style={{ fontSize: 13, color: 'var(--ink-2)' }}>Activity</h2>
            {activity.map((a) => (
              <div key={a.id}><time dateTime={a.at}>{fmtDate(a.at)}</time><span>{a.body}</span></div>
            ))}
          </div>
        </section>
      </div>
    </>
  );
}
