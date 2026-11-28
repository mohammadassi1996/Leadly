import postgres from 'postgres';

// One connection pool per server instance. On Vercel use Supabase's pooler URL
// (port 6543, transaction mode); prepared statements are off for that reason.
const globalForDb = globalThis as unknown as { leadlySql?: postgres.Sql };

function connect() {
  const url = process.env.SUPABASE_DB_URL;
  if (!url) throw new Error('SUPABASE_DB_URL is not set');
  const local = /localhost|127\.0\.0\.1/.test(url);
  return postgres(url, {
    ssl: local ? false : 'require',
    prepare: false,
    max: 3,
    idle_timeout: 20,
    onnotice: () => {},
  });
}

export function db(): postgres.Sql {
  if (!globalForDb.leadlySql) globalForDb.leadlySql = connect();
  return globalForDb.leadlySql;
}
