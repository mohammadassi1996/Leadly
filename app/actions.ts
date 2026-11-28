'use server';
import { redirect } from 'next/navigation';
import { supabaseServer } from '@/lib/supabase/server';
import { authDisabled } from '@/lib/supabase/config';

export async function signOut() {
  if (!authDisabled) {
    const supabase = await supabaseServer();
    await supabase.auth.signOut();
  }
  redirect('/login');
}
