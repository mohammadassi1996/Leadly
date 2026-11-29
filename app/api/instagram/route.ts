import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { runIgSearch, syncCreditQuota } from '@/lib/instagram';
import { hasScrapflyKey } from '@/lib/scrapfly';

// One search = one Scrapfly request (a few seconds) plus saving about 10 leads.
export const maxDuration = 60;

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  try {
    if (!hasScrapflyKey()) throw new Error('SCRAPFLY_API_KEY is not set on the server');
    const { category, city, area, force } = await req.json();
    const r = await runIgSearch({ category: String(category), city: String(city), area: area ? String(area) : undefined, force: force === true });
    // Read Scrapfly's real usage after every search (free call), so the meter matches the dashboard.
    return NextResponse.json({ ...r, quota: await syncCreditQuota() });
  } catch (e) {
    return fail(e);
  }
}
