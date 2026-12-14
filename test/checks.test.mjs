import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { judge, keyHeaders, ruleFor } from '../monitor/lib/checks.mjs';

const cfg = JSON.parse(readFileSync(new URL('../config/monitor.json', import.meta.url), 'utf8'));
const byId = Object.fromEntries(cfg.checks.map((c) => [c.id, c]));

test('status and body rules', () => {
  const rule = { status: [200], bodyIncludes: '<div id="root"' };
  assert.equal(judge(byId.website.expect, { status: 200, body: '' }).outcome, 'ok');
  assert.equal(judge(rule, { status: 200, body: '<div id="root"></div>' }).outcome, 'ok');
  assert.deepEqual(judge(rule, { status: 503, body: '' }), { outcome: 'fail', reason: 'HTTP 503', detail: 'HTTP 503' });
  assert.equal(judge(rule, { status: 200, body: 'Oops' }).reason, 'Expected page content missing');
  assert.equal(judge({ statusBelow: 500 }, { status: 401 }).outcome, 'ok');
  assert.equal(judge({ statusBelow: 500 }, { status: 502 }).outcome, 'fail');
});

test('a Cloudflare challenge is inconclusive, whatever the status', () => {
  assert.equal(judge({ status: [200] }, { status: 403, body: '', cfMitigated: true }).outcome, 'inconclusive');
});

test('keyed checks use the laxer rule only without a key', () => {
  assert.deepEqual(ruleFor(byId.signin, true), { status: [200] });
  assert.deepEqual(ruleFor(byId.signin, false), { statusBelow: 500, inconclusive: [401, 403] });
  assert.deepEqual(ruleFor(byId.website, false), byId.website.expect);
});

test('data service: only a real 200 from the table endpoint counts as working', () => {
  assert.match(byId.data.url, /\/rest\/v1\/changelog_entries\?select=id&limit=0$/);
  assert.equal(byId.data.method, undefined); // GET
  const keyed = ruleFor(byId.data, true);
  assert.equal(judge(keyed, { status: 200, body: '[]' }).outcome, 'ok');
  // 401 "Secret API key required" is the gateway talking; it never reached the database.
  assert.deepEqual(judge(keyed, { status: 401 }), { outcome: 'fail', reason: 'HTTP 401', detail: 'HTTP 401' });
  for (const status of [403, 404, 500, 503, 540]) assert.equal(judge(keyed, { status }).outcome, 'fail');
});

test('data service without a key: a gateway refusal is no verdict, a 5xx is still a failure', () => {
  const bare = ruleFor(byId.data, false);
  for (const status of [401, 403]) assert.equal(judge(bare, { status }).outcome, 'inconclusive');
  assert.equal(judge(bare, { status: 503 }).outcome, 'fail');
});

test('key headers: apikey always, Authorization only for JWT keys, nothing for unkeyed checks', () => {
  assert.deepEqual(keyHeaders(byId.signin, 'sb_publishable_x'), { apikey: 'sb_publishable_x' });
  assert.deepEqual(keyHeaders(byId.signin, 'eyJa.eyJb.c'), { apikey: 'eyJa.eyJb.c', authorization: 'Bearer eyJa.eyJb.c' });
  assert.deepEqual(keyHeaders(byId.website, 'sb_publishable_x'), {});
  assert.deepEqual(keyHeaders(byId.signin, null), {});
});

test('config: unique ids, regexes compile, no secrets', () => {
  const ids = [...cfg.checks, ...cfg.dependencies].map((x) => x.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const d of cfg.dependencies) {
    for (const src of [...(d.include ?? []), ...(d.exclude ?? []), ...(d.group ? [d.group] : [])]) new RegExp(src, 'i');
    assert.ok(d.feeds.length > 0);
  }
  assert.equal(cfg.supabase.publishableKey, '');
});
