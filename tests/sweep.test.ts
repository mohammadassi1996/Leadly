// Sweep engine tests against a real Postgres and a fake Google Places server.
// Needs TEST_DB_URL pointing at an EMPTY throwaway database, e.g.
//   TEST_DB_URL=postgres://postgres@localhost:5433/leadly_test npm test
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';

const TEST_DB_URL = process.env.TEST_DB_URL;
if (!TEST_DB_URL) {
  console.log('TEST_DB_URL not set, skipping sweep tests');
  process.exit(0);
}
process.env.SUPABASE_DB_URL = TEST_DB_URL;
process.env.GOOGLE_API_KEY = 'test-key';

// Fake world: a dense cluster of 300 clothing shops inside one Beirut square, plus a few scattered.
type P = { id: string; lat: number; lng: number };
const world: P[] = [];
for (let i = 0; i < 300; i++) world.push({ id: `dense-${i}`, lat: 33.885 + (i % 17) * 0.0007, lng: 35.5 + Math.floor(i / 17) * 0.0007 });
for (let i = 0; i < 40; i++) world.push({ id: `sparse-${i}`, lat: 33.83 + i * 0.002, lng: 35.49 + i * 0.002 });

let calls = 0;
let failNext = false;
const tokens = new Map<string, P[]>();
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    calls++;
    if (failNext) {
      failNext = false;
      res.writeHead(500).end('boom');
      return;
    }
    const b = JSON.parse(body);
    assert.equal(req.headers['x-goog-api-key'], 'test-key');
    assert.equal(b.strictTypeFiltering, true);
    let list: P[];
    if (b.pageToken) list = tokens.get(b.pageToken)!;
    else {
      const { low, high } = b.locationRestriction.rectangle;
      // Like Google: everything in the box, capped at 60.
      list = world
        .filter((p) => p.lat >= low.latitude && p.lat < high.latitude && p.lng >= low.longitude && p.lng < high.longitude)
        .slice(0, 60);
    }
    const page = list.slice(0, 20);
    const rest = list.slice(20);
    let nextPageToken: string | undefined;
    if (rest.length) {
      nextPageToken = `t${calls}`;
      tokens.set(nextPageToken, rest);
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      places: page.map((p) => ({
        id: p.id, displayName: { text: `Shop ${p.id}` }, primaryType: 'clothing_store', types: ['clothing_store', 'store'],
        nationalPhoneNumber: '01 234 567', internationalPhoneNumber: '+961 1 234 567',
        location: { latitude: p.lat, longitude: p.lng }, businessStatus: 'OPERATIONAL',
      })),
      nextPageToken,
    }));
  });
});

let sweepLib: typeof import('../lib/sweep');
let sql: import('postgres').Sql;

before(async () => {
  await new Promise<void>((r) => server.listen(0, r));
  process.env.GOOGLE_PLACES_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/`;
  execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, SUPABASE_DB_URL: TEST_DB_URL }, stdio: 'inherit' });
  sweepLib = await import('../lib/sweep');
  sql = (await import('../lib/db')).db();
  await sql`truncate lead_activity, leads, api_calls, sweep_squares, sweeps restart identity cascade`;
  await sql`update settings set value = '1000' where key = 'monthly_call_cap'`;
});

after(async () => {
  await sql.end();
  server.close();
});

async function runUntilStopped(id: number, max = 500) {
  let r = await sweepLib.runSweepStep(id);
  for (let i = 0; i < max && r.sweep.status === 'running'; i++) r = await sweepLib.runSweepStep(id);
  return r.sweep;
}

test('sweep stops at the target and resumes where it left off', async () => {
  const s1 = await sweepLib.startSweep('Beirut', 'clothing_store', 25);
  const done1 = await runUntilStopped(s1.id);
  assert.equal(done1.status, 'done');
  assert.ok(done1.new_leads >= 25);
  const [{ n: squaresAfter1 }] = await sql`select count(*)::int as n from sweep_squares where status in ('done','split')`;

  const s2 = await sweepLib.startSweep('Beirut', 'clothing_store', 10);
  const done2 = await runUntilStopped(s2.id);
  assert.equal(done2.status, 'done');
  const [{ n: squaresAfter2 }] = await sql`select count(*)::int as n from sweep_squares where status in ('done','split')`;
  assert.ok(squaresAfter2 > squaresAfter1, 'second sweep searched new squares instead of repeating old ones');
});

test('full sweep covers the city, splits dense squares, and never stores a place twice', async () => {
  const s = await sweepLib.startSweep('Beirut', 'clothing_store', 5000);
  const end = await runUntilStopped(s.id);
  assert.equal(end.status, 'covered');
  const [{ n: leads }] = await sql`select count(*)::int as n from leads`;
  const inBeirut = world.filter((p) => p.lat >= 33.8 && p.lat <= 33.92 && p.lng >= 35.48 && p.lng <= 35.59).length;
  assert.ok(leads > 60, `expected splitting to get past 60, got ${leads}`);
  assert.ok(leads <= inBeirut);
  const [{ n: splits }] = await sql`select count(*)::int as n from sweep_squares where status = 'split'`;
  assert.ok(splits >= 1);
  const [{ n: dupes }] = await sql`select count(*)::int as n from (select place_id from leads group by 1 having count(*) > 1) d`;
  assert.equal(dupes, 0);
  const [{ n: logged }] = await sql`select count(*)::int as n from api_calls`;
  assert.equal(logged, calls, 'every Google call was counted');
});

test('rep fields survive a re-sweep', async () => {
  const [lead] = await sql`select id from leads limit 1`;
  await sql`update leads set status = 'Accepted', notes = 'keep me', est_orders_per_day = 4 where id = ${lead.id}`;
  await sql`update sweep_squares set status = 'pending' where status = 'done'`;
  const s = await sweepLib.startSweep('Beirut', 'clothing_store', 5000);
  const end = await runUntilStopped(s.id);
  assert.equal(end.new_leads, 0);
  assert.ok(end.duplicates > 0);
  const [after] = await sql`select status, notes, est_orders_per_day from leads where id = ${lead.id}`;
  assert.deepEqual({ ...after }, { status: 'Accepted', notes: 'keep me', est_orders_per_day: 4 });
});

test('hard monthly cap: pauses and never sends a call past the cap', async () => {
  const [{ n: used }] = await sql`select count(*)::int as n from api_calls`;
  await sql`update settings set value = ${String(used + 4)} where key = 'monthly_call_cap'`;
  const before = calls;
  const s = await sweepLib.startSweep('Saida', 'clothing_store', 100);
  const end = await runUntilStopped(s.id);
  assert.equal(end.status, 'paused_quota');
  assert.ok(calls - before <= 4, `sent ${calls - before} calls with only 4 left`);
  const [{ n: usedNow }] = await sql`select count(*)::int as n from api_calls`;
  assert.ok(usedNow <= used + 4);
  await sql`update settings set value = '1000' where key = 'monthly_call_cap'`;
  await sweepLib.setSweepStatus(s.id, 'resume');
  const resumed = await runUntilStopped(s.id);
  assert.equal(resumed.status, 'covered');
});

test('a Google error stops the sweep and keeps the square in the queue', async () => {
  await sql`update sweep_squares set status = 'pending' where city = 'Tripoli'`;
  const s = await sweepLib.startSweep('Tripoli', 'clothing_store', 10);
  failNext = true;
  const r = await sweepLib.runSweepStep(s.id);
  assert.equal(r.sweep.status, 'error');
  const [{ n }] = await sql`select count(*)::int as n from sweep_squares where city = 'Tripoli' and status = 'pending'`;
  assert.equal(n, 16);
});
