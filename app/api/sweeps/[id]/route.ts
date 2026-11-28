import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { getQuota, setSweepStatus } from '@/lib/sweep';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guard();
  if (denied) return denied;
  try {
    const { action } = await req.json();
    if (action !== 'resume' && action !== 'stop') throw new Error('Unknown action');
    const sweep = await setSweepStatus(Number((await params).id), action);
    return NextResponse.json({ sweep, quota: await getQuota() });
  } catch (e) {
    return fail(e);
  }
}
