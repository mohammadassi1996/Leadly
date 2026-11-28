import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { getQuota, runSweepStep } from '@/lib/sweep';

// One step = one map square = up to 3 Google calls, so a few seconds.
export const maxDuration = 60;

export async function POST(_req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guard();
  if (denied) return denied;
  try {
    const result = await runSweepStep(Number((await params).id));
    return NextResponse.json({ ...result, quota: await getQuota() });
  } catch (e) {
    return fail(e, 500);
  }
}
