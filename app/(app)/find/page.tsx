import { db } from '@/lib/db';
import { CITIES } from '@/lib/constants';
import { getCategories } from '@/lib/leads';
import { getChecklist, getQuota, type Sweep } from '@/lib/sweep';
import { SweepPanel } from './SweepPanel';

export default async function FindPage() {
  const sql = db();
  const [categories, quota, checklist, sweeps] = await Promise.all([
    getCategories(),
    getQuota(),
    getChecklist(),
    sql<(Sweep & { category_label: string })[]>`
      select s.*, c.label as category_label from sweeps s join categories c on c.type = s.category
      order by s.created_at desc limit 15`,
  ]);
  const [{ n: baseCount }] = await sql<{ n: number }[]>`select count(*)::int as n from base_squares`;
  const baseByCity = Object.fromEntries(
    (await sql<{ city: string; n: number }[]>`select city, count(*)::int as n from base_squares group by city`).map((r) => [r.city, r.n]),
  );

  return (
    <>
      <header>
        <h1>Find leads</h1>
        <p className="sub">
          Pick a category, a city and how many new leads you want. Leadly searches Google Maps square by square
          ({baseCount} squares of 2 km), splits any square that has too many results, skips businesses you already have,
          and picks up where the last sweep stopped.
        </p>
      </header>
      <SweepPanel
        categories={categories}
        cities={[...CITIES]}
        baseByCity={baseByCity}
        initialQuota={quota}
        initialSweeps={sweeps}
        checklist={checklist}
      />
    </>
  );
}
