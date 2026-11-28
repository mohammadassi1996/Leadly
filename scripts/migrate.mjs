// Applies supabase/migrations/*.sql in order to SUPABASE_DB_URL, once each.
// Usage: SUPABASE_DB_URL=... npm run db:migrate
import fs from 'node:fs';
import path from 'node:path';
import postgres from 'postgres';

const url = process.env.SUPABASE_DB_URL;
if (!url) {
  console.error('SUPABASE_DB_URL is not set.');
  process.exit(1);
}
const local = /localhost|127\.0\.0\.1|\/tmp|host=\//.test(url);
const sql = postgres(url, { ssl: local ? false : 'require', prepare: false, max: 1, onnotice: () => {} });
const dir = path.join(process.cwd(), 'supabase', 'migrations');

try {
  await sql`create table if not exists schema_migrations (name text primary key, applied_at timestamptz not null default now())`;
  await sql`alter table schema_migrations enable row level security`;
  const done = new Set((await sql`select name from schema_migrations`).map((r) => r.name));
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.sql')).sort()) {
    if (done.has(file)) continue;
    const text = fs.readFileSync(path.join(dir, file), 'utf8');
    await sql.begin(async (tx) => {
      await tx.unsafe(text);
      await tx`insert into schema_migrations (name) values (${file})`;
    });
    console.log('applied', file);
  }
  console.log('database is up to date');
} finally {
  await sql.end();
}
