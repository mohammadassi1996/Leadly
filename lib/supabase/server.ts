import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { redirect } from 'next/navigation';
import { authDisabled, supabaseAnonKey, supabaseUrl } from './config';

export async function supabaseServer() {
  const store = await cookies();
  return createServerClient(supabaseUrl, supabaseAnonKey, {
    cookies: {
      getAll: () => store.getAll(),
      setAll: (list) => {
        try {
          list.forEach(({ name, value, options }) => store.set(name, value, options));
        } catch {
          // Called from a server component; the middleware refreshes cookies instead.
        }
      },
    },
  });
}

/** The signed-in user, or null. */
export async function currentUser(): Promise<{ email: string } | null> {
  if (authDisabled) return { email: 'dev@localhost' };
  const supabase = await supabaseServer();
  const { data } = await supabase.auth.getUser();
  return data.user ? { email: data.user.email ?? '' } : null;
}

/** For pages and server actions: send to /login when signed out. */
export async function requireUser() {
  const user = await currentUser();
  if (!user) redirect('/login');
  return user;
}
