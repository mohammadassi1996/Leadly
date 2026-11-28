import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { getQuota, startSweep } from '@/lib/sweep';

export async function POST(req: Request) {
  const denied = await guard();
  if (denied) return denied;
  try {
    const { city, category, target } = await req.json();
    const sweep = await startSweep(String(city), String(category), Number(target));
    return NextResponse.json({ sweep, quota: await getQuota() });
  } catch (e) {
    return fail(e);
  }
}
