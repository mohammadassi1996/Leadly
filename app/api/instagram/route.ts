import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { getCreditQuota, startIgSearch } from '@/lib/instagram';
import { hasScrapflyKey } from '@/lib/scrapfly';

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  try {
    if (!hasScrapflyKey()) throw new Error('SCRAPFLY_API_KEY is not set on the server');
    const { category, city, force } = await req.json();
    const r = await startIgSearch({ category: String(category), city: String(city), force: force === true });
    return NextResponse.json({ ...r, quota: await getCreditQuota() });
  } catch (e) {
    return fail(e);
  }
}
