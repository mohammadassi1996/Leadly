import Link from 'next/link';
import { db } from '@/lib/db';
import { CITIES } from '@/lib/constants';
import { getCategories } from '@/lib/leads';
import { getChecklist, getQuota, type Sweep } from '@/lib/sweep';
import { IG_SEARCH_BUDGET, recentIgSearches, syncCreditQuota } from '@/lib/instagram';
import { hasScrapflyKey } from '@/lib/scrapfly';
import { SweepPanel } from './SweepPanel';
import { InstagramPanel } from './InstagramPanel';

type SP = Promise<Record<string, string | string[] | undefined>>;

export default async function FindPage({ searchParams }: { searchParams: SP }) {
  const tab = (await searchParams).tab === 'instagram' ? 'instagram' : 'google';
  const categories = await getCategories();

  return (
    <>
      <header>
        <h1>Find leads</h1>
        <p className="sub">
          {tab === 'google'
            ? 'Pick a category, a city and how many new leads you want. Leadly searches Google Maps square by square, splits any square that has too many results, skips businesses you already have, and picks up where the last sweep stopped.'
            : 'Pick a category and a city, and optionally an area. Leadly finds shops on Instagram and saves them with your Google leads, skipping the ones you already have.'}
        </p>
      </header>
      <nav className="row" aria-label="Lead source">
        <Link href="/find" className={`btn${tab === 'google' ? ' primary dark' : ''}`} aria-current={tab === 'google' ? 'page' : undefined}>Google Maps</Link>
        <Link href="/find?tab=instagram" className={`btn${tab === 'instagram' ? ' primary dark' : ''}`} aria-current={tab === 'instagram' ? 'page' : undefined}>Instagram</Link>
      </nav>
      {tab === 'google' ? <GoogleTab categories={categories} /> : <InstagramTab categories={categories} />}
    </>
  );
}

async function GoogleTab({ categories }: { categories: Awaited<ReturnType<typeof getCategories>> }) {
  const sql = db();
  const [quota, checklist, sweeps] = await Promise.all([
    getQuota(),
    getChecklist(),
    sql<(Sweep & { category_label: string })[]>`
      select s.*, c.label as category_label from sweeps s join categories c on c.type = s.category
      order by s.created_at desc limit 15`,
  ]);
  const baseByCity = Object.fromEntries(
    (await sql<{ city: string; n: number }[]>`select city, count(*)::int as n from base_squares group by city`).map((r) => [r.city, r.n]),
  );
  return (
    <SweepPanel
      categories={categories}
      cities={[...CITIES]}
      baseByCity={baseByCity}
      initialQuota={quota}
      initialSweeps={sweeps}
      checklist={checklist}
    />
  );
}

async function InstagramTab({ categories }: { categories: Awaited<ReturnType<typeof getCategories>> }) {
  const [quota, searches] = await Promise.all([syncCreditQuota(), recentIgSearches()]);
  return (
    <InstagramPanel
      categories={categories}
      cities={[...CITIES]}
      initialQuota={quota}
      initialSearches={searches}
      budget={IG_SEARCH_BUDGET}
      keySet={hasScrapflyKey()}
    />
  );
}
