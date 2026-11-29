// Instagram search: parsing (always runs) + search/save against a real Postgres and a fake Scrapfly
// (needs TEST_DB_URL pointing at an EMPTY throwaway database, like sweep.test.ts).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { execFileSync } from 'node:child_process';
import type { AddressInfo } from 'node:net';
import { normalizeLbPhone, phonesInText } from '../lib/phone';
import { buildQuery, parseCount, parseDdgResults, profileUsername, similarNames } from '../lib/instagram';

const fixture = fs.readFileSync(new URL('./fixtures/ddg_shoes_beirut.html', import.meta.url), 'utf8');

test('phone numbers normalize to +961', () => {
  assert.equal(normalizeLbPhone('01 234 567'), '+9611234567');
  assert.equal(normalizeLbPhone('+961 1 234 567'), '+9611234567');
  assert.equal(normalizeLbPhone('00961 1234567'), '+9611234567');
  assert.equal(normalizeLbPhone('03 123 456'), '+9613123456');
  assert.equal(normalizeLbPhone('+9613897907'), '+9613897907');
  assert.equal(normalizeLbPhone('76 698323'), '+96176698323');
  assert.equal(normalizeLbPhone('+1 555 123 4567'), null);
  assert.equal(normalizeLbPhone('123'), null);
  assert.deepEqual(phonesInText('Mar Elias T: 01815103 - 76359103 whatsapp'), ['+9611815103', '+96176359103']);
  assert.deepEqual(phonesInText('DM us 03800379- Beirut'), ['+9613800379']);
});

test('counts, links and names', () => {
  assert.equal(parseCount('41K'), 41000);
  assert.equal(parseCount('1.2M'), 1200000);
  assert.equal(parseCount('4,336'), 4336);
  assert.equal(profileUsername('https://www.instagram.com/boho.shoes.beirut/'), 'boho.shoes.beirut');
  assert.equal(profileUsername('https://www.instagram.com/popular/shoe-stores-in-lebanon/'), null);
  assert.equal(profileUsername('https://www.instagram.com/p/ABC123/'), null);
  assert.equal(profileUsername('https://www.instagram.com/reel/ABC123/'), null);
  assert.ok(similarNames('Grand Shoes', 'Grand Shoes Lb'));
  assert.ok(similarNames('Sepato Shoes Beirut', 'sepato shoes'));
  assert.ok(!similarNames('Shoe Store', 'Shoes Store In Lebanon'));
  assert.ok(!similarNames('BEIRUT SHOES', 'Oneway Shoes'));
  assert.ok(!similarNames('BohoShoes', 'BEIRUT SHOES'));
  assert.equal(buildQuery('Shoes', 'Beirut', 'Achrafieh'), 'Shoes in Beirut Achrafieh Lebanon site:instagram.com');
  assert.equal(buildQuery('Shoes', 'Saida', ''), 'Shoes in Sidon Lebanon site:instagram.com');
});

test('parses a real DuckDuckGo page into complete Instagram results', () => {
  const r = parseDdgResults(fixture);
  assert.equal(r.length, 9, 'the "popular" list page is not a profile');
  const boho = r.find((x) => x.username === 'boho.shoes.beirut')!;
  assert.deepEqual(
    { name: boho.name, followers: boho.followers, following: boho.following, posts: boho.posts, phones: boho.phones, complete: boho.complete },
    { name: 'BohoShoes', followers: 41000, following: 4336, posts: 1590, phones: ['+9613897907'], complete: true },
  );
  assert.match(boho.bio!, /Incredible Footwear/);
  const grand = r.find((x) => x.username === 'grandshoeslb')!;
  assert.deepEqual(grand.phones, ['+9611815103', '+96176359103']);
  const shoo = r.find((x) => x.username === 'shoosports.lb')!;
  assert.equal(shoo.followers, 82000);
  assert.equal(shoo.bio, null);
  assert.equal(shoo.name, 'Shoes Store In Lebanon');
  assert.ok(r.every((x) => x.complete));
});

// ---------- database part ----------
const TEST_DB_URL = process.env.TEST_DB_URL;

let scrapfly: http.Server;
let calls: string[] = [];
let page = fixture;
let accountUsed = 75;
let sql: import('postgres').Sql;
let ig: typeof import('../lib/instagram');

before(async () => {
  if (!TEST_DB_URL) return;
  process.env.SUPABASE_DB_URL = TEST_DB_URL;
  process.env.SCRAPFLY_API_KEY = 'test-key';
  scrapfly = http.createServer((req, res) => {
    const u = new URL(req.url!, 'http://x');
    assert.equal(u.searchParams.get('key'), 'test-key');
    if (u.pathname === '/account') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ subscription: { usage: { scrape: { current: accountUsed, limit: 1000, remaining: 1000 - accountUsed } } } }));
      return;
    }
    assert.equal(u.searchParams.get('asp'), null, 'cheap mode: no anti-bot');
    calls.push(new URL(u.searchParams.get('url')!).searchParams.get('q')!);
    res.writeHead(200, { 'content-type': 'application/json', 'x-scrapfly-api-cost': '1' });
    res.end(JSON.stringify({ result: { status_code: 200, content: page } }));
  });
  await new Promise<void>((r) => scrapfly.listen(0, r));
  process.env.SCRAPFLY_URL = `http://127.0.0.1:${(scrapfly.address() as AddressInfo).port}`;
  execFileSync('node', ['scripts/migrate.mjs'], { env: { ...process.env, SUPABASE_DB_URL: TEST_DB_URL }, stdio: 'inherit' });
  ig = await import('../lib/instagram');
  sql = (await import('../lib/db')).db();
  await sql`truncate lead_activity, leads, scrapfly_calls, ig_searches restart identity cascade`;
  await sql`update settings set value = '1000' where key = 'scrapfly_monthly_credit_cap'`;
});

after(async () => {
  if (!TEST_DB_URL) return;
  await sql.end();
  scrapfly.close();
});

const dbTest = (name: string, fn: () => Promise<void>) => test(name, { skip: !TEST_DB_URL && 'TEST_DB_URL not set' }, fn);

dbTest('a search saves new shops, merges with a Google lead on phone, and flags a similar name', async () => {
  // A Google lead with Grand Shoes' landline in another format, and one named like Sepato.
  await sql`insert into leads (place_id, name, phone, phone_intl, city, category) values
    ('g-grand', 'Grand Shoes', '01 815 103', '+961 1 815 103', 'Beirut', 'shoe_store'),
    ('g-sepato', 'Sepato Shoes', null, null, 'Beirut', 'shoe_store')`;
  const r = await ig.runIgSearch({ category: 'shoe_store', city: 'Beirut', area: 'Achrafieh' });
  assert.ok(r.search);
  assert.deepEqual(calls, ['Shoes in Beirut Achrafieh Lebanon site:instagram.com']);
  assert.equal(r.search.found, 9);
  assert.equal(r.search.merged, 1);
  assert.equal(r.search.saved, 8);
  assert.equal(r.search.credits, 1);
  const [grand] = await sql`select ig_username, ig_followers, name, place_id from leads where place_id = 'g-grand'`;
  assert.deepEqual({ ...grand }, { ig_username: 'grandshoeslb', ig_followers: 2209, name: 'Grand Shoes', place_id: 'g-grand' });
  const [sep] = await sql`select l.possible_duplicate_of, g.place_id from leads l join leads g on g.id = l.possible_duplicate_of where l.ig_username = 'sepatoshoes'`;
  assert.equal(sep.place_id, 'g-sepato');
  const [boho] = await sql`select phone, phone_intl, phone_norm, city, category from leads where ig_username = 'boho.shoes.beirut'`;
  assert.deepEqual({ ...boho }, { phone: '+961 3 897 907', phone_intl: '+9613897907', phone_norm: '+9613897907', city: 'Beirut', category: 'shoe_store' });
  const [{ used }] = await sql`select sum(credits)::int as used from scrapfly_calls`;
  assert.equal(used, 1);
});

dbTest('the same search within 30 days warns first, and a forced rerun saves no duplicates', async () => {
  const before = calls.length;
  const warn = await ig.runIgSearch({ category: 'shoe_store', city: 'Beirut', area: 'achrafieh' });
  assert.equal(warn.search, null);
  assert.ok(warn.recent);
  assert.equal(calls.length, before, 'no credit spent on the warning');
  const again = await ig.runIgSearch({ category: 'shoe_store', city: 'Beirut', area: 'Achrafieh', force: true });
  assert.equal(again.search!.saved, 0);
  assert.equal(again.search!.already_had, 9);
  const [{ n }] = await sql`select count(*)::int as n from leads`;
  assert.equal(n, 10);
});

dbTest('summaries without follower counts are still saved, and never wipe known numbers', async () => {
  page = fixture.replace(/[\d.,]+K? Followers, [\d.,]+ Following, [\d.,]+ Posts - /g, '');
  const r = await ig.runIgSearch({ category: 'clothing_store', city: 'Tripoli' });
  assert.equal(r.search!.found, 9);
  assert.equal(r.search!.skipped, 0);
  assert.equal(r.search!.already_had, 9, 'same shops as the Beirut search');
  const [boho] = await sql`select ig_followers, ig_name from leads where ig_username = 'boho.shoes.beirut'`;
  assert.deepEqual({ ...boho }, { ig_followers: 41000, ig_name: 'BohoShoes' });
  await sql`delete from leads where ig_username = 'floshoes.lb'`;
  const r2 = await ig.runIgSearch({ category: 'clothing_store', city: 'Tripoli', force: true });
  assert.equal(r2.search!.saved, 1);
  const [flo] = await sql`select ig_followers, name, city from leads where ig_username = 'floshoes.lb'`;
  assert.deepEqual({ ...flo }, { ig_followers: null, name: 'FLO Lebanon', city: 'Tripoli' });
  page = fixture;
});

dbTest('the monthly credit cap stops searches before they are sent', async () => {
  const [{ used }] = await sql`select sum(coalesce(credits, reserved))::int as used from scrapfly_calls`;
  await sql`update settings set value = ${String(used + 2)} where key = 'scrapfly_monthly_credit_cap'`;
  const before = calls.length;
  await assert.rejects(ig.runIgSearch({ category: 'gift_shop', city: 'Saida' }), /Monthly Scrapfly limit/);
  assert.equal(calls.length, before);
  await sql`update settings set value = '1000' where key = 'scrapfly_monthly_credit_cap'`;
});

dbTest('the meter follows Scrapfly\'s own number after a sync, plus calls sent since', async () => {
  accountUsed = 80;
  const q = await ig.syncCreditQuota();
  assert.equal(q.used, 80);
  assert.ok(q.syncedAt);
  await sql`insert into scrapfly_calls (reserved, credits) values (5, 1)`;
  assert.equal((await ig.getCreditQuota()).used, 81);
  await sql`update settings set value = '82' where key = 'scrapfly_monthly_credit_cap'`;
  await assert.rejects(ig.runIgSearch({ category: 'toy_store', city: 'Saida' }), /Monthly Scrapfly limit/);
  await sql`update settings set value = '1000' where key = 'scrapfly_monthly_credit_cap'`;
});
