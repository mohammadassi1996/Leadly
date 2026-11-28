import { NextResponse } from 'next/server';
import { currentUser } from './supabase/server';

export async function guard() {
  const user = await currentUser();
  return user ? null : NextResponse.json({ error: 'Not signed in' }, { status: 401 });
}

export function fail(e: unknown, status = 400) {
  return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status });
}
