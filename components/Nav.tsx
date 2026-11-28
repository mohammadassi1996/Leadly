'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ListIcon, PipelineIcon, SearchIcon } from './icons';
import { signOut } from '@/app/actions';

export function Nav({ email }: { email: string }) {
  const path = usePathname();
  const leadsActive = path === '/' || path.startsWith('/leads');
  return (
    <nav className="nav" aria-label="Main">
      <div className="brand">Leadly</div>
      <Link href="/" className={leadsActive ? 'active' : ''}><ListIcon />Leads</Link>
      <Link href="/find" className={path.startsWith('/find') ? 'active' : ''}><SearchIcon />Find leads</Link>
      <span className="disabled" style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 12, color: '#9ea19a' }}>
        <PipelineIcon />Pipeline <span className="later">(later)</span>
      </span>
      <div className="spacer" />
      <div className="who">{email}</div>
      <form action={signOut}><button className="signout" type="submit">Sign out</button></form>
    </nav>
  );
}
