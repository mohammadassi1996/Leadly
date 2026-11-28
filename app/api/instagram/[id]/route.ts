import { NextResponse } from 'next/server';
import { fail, guard } from '@/lib/api';
import { setIgSearchStatus } from '@/lib/instagram';

export async function POST(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const denied = await guard();
  if (denied) return denied;
  try {
    const { action } = await req.json();
    if (action !== 'resume' && action !== 'stop') throw new Error('Unknown action');
    return NextResponse.json({ search: await setIgSearchStatus(Number((await params).id), action) });
  } catch (e) {
    return fail(e);
  }
}
