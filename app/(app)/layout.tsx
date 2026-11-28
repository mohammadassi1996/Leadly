import { Nav } from '@/components/Nav';
import { requireUser } from '@/lib/supabase/server';

export const dynamic = 'force-dynamic';

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  return (
    <div className="shell">
      <Nav email={user.email} />
      <main className="main">{children}</main>
    </div>
  );
}
