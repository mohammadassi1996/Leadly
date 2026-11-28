export const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
export const supabaseAnonKey = process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ?? '';

/** Local development only: skip login when Supabase isn't configured. Never active in production. */
export const authDisabled = process.env.NODE_ENV !== 'production' && process.env.LEADLY_DEV_NO_AUTH === '1';
