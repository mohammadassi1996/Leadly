import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { getCreditQuota, runIgStep } from '@/lib/instagram';

// One step = at most one Scrapfly call. Anti-bot requests can take 10 to 60 seconds.
export const maxDuration = 60;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guard();
  if (denied) return denied;
  try {
    const result = await runIgStep(Number((await params).id));
    return NextResponse.json({ ...result, quota: await getCreditQuota() });
  } catch (e) {
    return fail(e, 500);
  }
}
