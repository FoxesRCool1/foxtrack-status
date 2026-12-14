import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { evaluate, parseFeed, resolveDependency } from '../monitor/lib/feeds.mjs';

const fixture = (name) => JSON.parse(readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8'));
const NOW = Date.parse('2026-12-14T05:00:00Z');
const judge = (dep, name) => evaluate(dep, parseFeed(fixture(name), NOW));
const names = (r) => r.parts.map((p) => p.name);

const supabase = { url: 'https://status.supabase.com', include: ['^API Gateway$', '^Auth$', '^Database$', '^Storage$', '^Realtime$'], onNoMatch: 'all' };

test('Statuspage summary: relevant parts, group headers skipped, unrelated components ignored', () => {
  const r = judge({ ...supabase, incidentsWithoutComponents: false }, 'statuspage-supabase');
  assert.deepEqual(names(r), ['API Gateway', 'Auth', 'Database', 'Storage', 'Realtime']);
  assert.equal(r.state, 'degraded'); // Auth is degraded; Management API's major outage is not ours
  assert.deepEqual(r.incidents.map((i) => i.title), ['Elevated Auth latency']);
  assert.equal(r.incidents[0].url, 'https://stspg.io/abc');
});

test('Statuspage: an incident naming no component counts unless incidentsWithoutComponents is false', () => {
  const r = judge(supabase, 'statuspage-supabase');
  assert.equal(r.state, 'outage');
  assert.deepEqual(r.incidents.map((i) => i.title), ['Elevated Auth latency', 'Something generic']);
});

test('Cloudflare: a lone data-centre component under maintenance and an overall "minor" is ok', () => {
  const cloudflare = {
    url: 'https://www.cloudflarestatus.com', group: '^Cloudflare Sites and Services$', onNoMatch: 'unknown', incidentsWithoutComponents: false,
    include: ['^CDN/Cache$', '^Authoritative DNS$', '^Network$', '^Pages$', '^Workers$'],
  };
  const r = judge(cloudflare, 'statuspage-cloudflare');
  assert.equal(r.state, 'ok');
  assert.deepEqual(names(r), ['CDN/Cache', 'Authoritative DNS', 'Workers']);
  assert.deepEqual(r.incidents, []);
});

test('no relevant part: onNoMatch "unknown" gives unknown, "all" uses every part', () => {
  const base = { url: 'u', include: ['^Nope$'] };
  const unknown = judge({ ...base, onNoMatch: 'unknown' }, 'statuspage-supabase');
  assert.equal(unknown.state, 'unknown');
  assert.equal(unknown.note, 'Could not find the expected parts in the feed');
  const all = judge({ ...base, onNoMatch: 'all', incidentsWithoutComponents: false }, 'statuspage-supabase');
  assert.equal(all.state, 'outage'); // Management API is now relevant
  assert.equal(all.parts.length, 7);
});

test('exclude removes parts', () => {
  const r = judge({ url: 'u', include: [], exclude: ['dash', 'management'], incidentsWithoutComponents: false }, 'statuspage-supabase');
  assert.deepEqual(names(r), ['API Gateway', 'Auth', 'Database', 'Storage', 'Realtime']);
});

test('Statuspage status.json only: overall indicator, no parts', () => {
  const r = judge({ url: 'u' }, 'statuspage-status-only');
  assert.equal(r.state, 'degraded');
  assert.deepEqual(r.parts, []);
  for (const [indicator, state] of [['none', 'ok'], ['major', 'outage'], ['critical', 'outage'], ['maintenance', 'maintenance']]) {
    assert.equal(evaluate({ url: 'u' }, parseFeed({ status: { indicator } }, NOW)).state, state);
  }
});

test('Better Stack index.json: parts, not_monitored skipped, open non-maintenance reports are incidents', () => {
  const r = judge({ url: 'https://status.polar.sh', include: [] }, 'betterstack-index');
  assert.deepEqual(r.parts, [{ name: 'API', state: 'ok' }, { name: 'Checkout', state: 'degraded' }]);
  assert.equal(r.state, 'degraded');
  assert.deepEqual(r.incidents, [{ title: 'Slow checkout', impact: 'degraded', startedAt: '2026-12-14T03:00:00.000Z', url: 'https://status.polar.sh' }]);
});

test('Instatus summary: overall status and active incidents', () => {
  const r = judge({ url: 'u' }, 'instatus-summary');
  assert.equal(r.state, 'outage'); // MAJOROUTAGE incident
  assert.deepEqual(r.incidents.map((i) => i.title), ['API errors']);
  assert.equal(r.incidents[0].url, 'https://example.instatus.com/i1');
});

test('in-progress maintenance touching a relevant component gives maintenance', () => {
  const feed = fixture('statuspage-supabase');
  feed.scheduled_maintenances = [{ name: 'm', impact: 'maintenance', status: 'in_progress', started_at: 'x', shortlink: 's', components: [{ id: 'c4', name: 'Storage' }] }];
  feed.incidents = [];
  feed.components[1].status = 'operational';
  assert.equal(evaluate(supabase, parseFeed(feed, NOW)).state, 'maintenance');
  feed.scheduled_maintenances[0].status = 'scheduled';
  assert.equal(evaluate(supabase, parseFeed(feed, NOW)).state, 'ok');
});

test('unrecognised shapes are rejected', () => {
  for (const j of [null, 'html', [], {}, { status: { indicator: 'weird' } }, { components: [] }, { page: { status: 'UP' } }]) assert.equal(parseFeed(j, NOW), null);
});

test('resolveDependency: first feed that parses wins; failures fall through', async () => {
  const dep = { id: 'p', name: 'Polar', affects: 'x', url: 'https://p', feeds: ['https://p/html', 'https://p/weird', 'https://p/index.json', 'https://p/never'], include: [] };
  const seen = [];
  const fetchJson = async (url) => {
    seen.push(url);
    if (url.endsWith('/html')) throw new SyntaxError('Unexpected token <');
    if (url.endsWith('/weird')) return { hello: 'world' };
    return fixture('betterstack-index');
  };
  const { feedUrl, result } = await resolveDependency(dep, fetchJson, NOW);
  assert.equal(feedUrl, 'https://p/index.json');
  assert.deepEqual(seen, ['https://p/html', 'https://p/weird', 'https://p/index.json']);
  assert.equal(result.state, 'degraded');
  assert.equal(result.fetchedAt, '2026-12-14T05:00:00.000Z');
  assert.equal(result.note, undefined);
});

test('resolveDependency: unreadable feeds mean unknown, never outage', async () => {
  const dep = { id: 'p', name: 'Polar', affects: 'x', url: 'https://p', feeds: ['https://p/a', 'https://p/b'] };
  const { feedUrl, result } = await resolveDependency(dep, async (u) => { if (u.endsWith('a')) throw new Error('HTTP 503'); return '<html>'; }, NOW);
  assert.equal(feedUrl, null);
  assert.equal(result.state, 'unknown');
  assert.equal(result.note, 'Could not read the status feed');
  assert.deepEqual(result.parts, []);
});
