// Display rules of the page: headline, stale data, day bars, uptime, incident list.
import test from 'node:test';
import assert from 'node:assert/strict';
import {
  STALE_AFTER_MS, dayBars, formatDuration, formatUptime, headline, isStale,
  lastDays, leadingBlankDays, recentIncidents, timeAgo, uptimePercent,
} from '../site/js/view.js';

const NOW = Date.parse('2026-12-14T10:00:00Z');
const MIN = 60_000;
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString();

const check = (id, name, state, critical) => ({ id, name, state, critical });
const dep = (name, state, affects = 'Subscriptions and payments') => ({ id: name.toLowerCase(), name, state, affects });
const status = ({ age = 3 * MIN, states = ['up', 'up', 'up'], dependencies = [] } = {}) => ({
  checkedAt: iso(NOW - age),
  checks: [
    check('website', 'Website', states[0], true),
    check('signin', 'Sign-in', states[1], false),
    check('data', 'Data service', states[2], true),
  ],
  dependencies,
});

test('all checks up reads "All working"', () => {
  const head = headline(status(), NOW);
  assert.equal(head.level, 'ok');
  assert.equal(head.title, 'All working');
  assert.equal(head.detail, 'Website, sign-in and data service are all responding.');
});

test('a critical check down reads "FoxTrack is down"', () => {
  const head = headline(status({ states: ['down', 'up', 'up'] }), NOW);
  assert.equal(head.level, 'down');
  assert.equal(head.title, 'FoxTrack is down');
  assert.equal(head.detail, 'Website is not responding.');
  assert.equal(headline(status({ states: ['up', 'down', 'down'] }), NOW).detail, 'Sign-in and data service are not responding.');
});

test('only a non-critical check down reads "Some problems"', () => {
  const head = headline(status({ states: ['up', 'down', 'up'] }), NOW);
  assert.equal(head.level, 'problems');
  assert.equal(head.title, 'Some problems');
  assert.match(head.detail, /^Sign-in is not responding\./);
});

test('one unconfirmed failure does not change the headline', () => {
  const head = headline(status({ states: ['failing', 'up', 'up'] }), NOW);
  assert.equal(head.level, 'ok');
  assert.match(head.detail, /Website failed one check just now and is being checked again\./);
});

test('a provider outage turns the page to "Some problems"', () => {
  const head = headline(status({ dependencies: [dep('Polar', 'outage')] }), NOW);
  assert.equal(head.level, 'problems');
  assert.equal(head.title, 'Some problems');
  assert.equal(head.detail, 'Polar is reporting an outage. That can affect subscriptions and payments.');
});

test('a minor provider issue keeps "All working" and adds one short line', () => {
  // Real case: Cloudflare carried a minor Workers incident for weeks that never touched FoxTrack.
  const head = headline(status({ dependencies: [dep('Cloudflare', 'degraded'), dep('Resend', 'ok')] }), NOW);
  assert.equal(head.level, 'ok');
  assert.equal(head.title, 'All working');
  assert.equal(head.detail, 'Website, sign-in and data service are all responding. Cloudflare is reporting a minor issue.');
  const two = headline(status({ dependencies: [dep('Cloudflare', 'degraded'), dep('Polar', 'degraded')] }), NOW);
  assert.equal(two.level, 'ok');
  assert.match(two.detail, /Cloudflare and Polar are reporting minor issues\.$/);
});

test('minor provider issues are still named when something else is wrong', () => {
  const head = headline(status({ states: ['up', 'down', 'up'], dependencies: [dep('Supabase', 'degraded')] }), NOW);
  assert.equal(head.level, 'problems');
  assert.equal(head.detail, 'Sign-in is not responding. Supabase is reporting a minor issue.');
  assert.equal(headline(status({ states: ['failing', 'up', 'up'], dependencies: [dep('Supabase', 'degraded')] }), NOW).level, 'ok');
});

test('unknown or maintenance providers do not turn the page yellow', () => {
  const head = headline(status({ dependencies: [dep('Shopify', 'unknown'), dep('Polar', 'maintenance'), dep('Resend', 'ok')] }), NOW);
  assert.equal(head.level, 'ok');
  assert.match(head.detail, /Polar has maintenance in progress\./);
  assert.doesNotMatch(head.detail, /Shopify/);
});

test('data older than 30 minutes is out of date, never green', () => {
  assert.equal(headline(status({ age: 30 * MIN }), NOW).level, 'ok');
  const head = headline(status({ age: 30 * MIN + 1000 }), NOW);
  assert.equal(head.level, 'stale');
  assert.equal(head.title, 'Status is out of date');
  assert.equal(isStale(status({ age: 31 * MIN }), NOW), true);
  assert.equal(isStale(status({ age: 29 * MIN }), NOW), false);
  assert.equal(STALE_AFTER_MS, 30 * MIN);
});

test('stale data hides a recorded outage too: we no longer know', () => {
  assert.equal(headline(status({ age: 5 * 60 * MIN, states: ['down', 'down', 'down'] }), NOW).level, 'stale');
});

test('missing or broken data is "No checks yet", and stale', () => {
  assert.equal(headline(null, NOW).level, 'empty');
  assert.equal(headline({ checkedAt: 'nonsense' }, NOW).level, 'empty');
  assert.equal(isStale(null, NOW), true);
});

test('when no check gave an answer the page does not claim green', () => {
  assert.equal(headline(status({ states: ['unknown', 'unknown', 'unknown'] }), NOW).level, 'unknown');
  const partly = headline(status({ states: ['up', 'unknown', 'up'] }), NOW);
  assert.equal(partly.level, 'ok');
  assert.match(partly.detail, /Sign-in could not be checked\./);
});

test('lastDays gives 90 UTC dates ending today', () => {
  const days = lastDays(NOW);
  assert.equal(days.length, 90);
  assert.equal(days.at(-1), '2026-12-14');
  assert.equal(days[0], '2026-09-16');
});

test('days before monitoring began are blank, not up', () => {
  const days = { '2026-12-12': [43200, 0], '2026-12-13': [86400, 600], '2026-12-14': [36000, 3600] };
  const bars = dayBars(days, NOW);
  assert.equal(bars.length, 90);
  assert.deepEqual(bars.slice(0, 87).map((b) => b.kind), Array(87).fill('none'));
  assert.deepEqual(bars.slice(-3).map((b) => b.kind), ['ok', 'minor', 'major']);
  assert.equal(bars.at(-2).down, 600);
});

test('the blank stretch before monitoring began is counted for its label', () => {
  const days = { '2026-12-12': [43200, 0], '2026-12-13': [0, 0], '2026-12-14': [36000, 0] };
  assert.equal(leadingBlankDays(dayBars(days, NOW)), 87); // a later unmonitored day is not part of it
  assert.equal(leadingBlankDays(dayBars({}, NOW)), 90);
  assert.equal(leadingBlankDays(dayBars({ '2026-09-16': [86400, 0] }, NOW)), 0);
});

test('a day with a bucket but zero monitored seconds is blank', () => {
  assert.equal(dayBars({ '2026-12-14': [0, 0] }, NOW).at(-1).kind, 'none');
});

test('uptime counts only monitored time', () => {
  const days = { '2026-12-13': [86400, 864], '2026-12-14': [86400, 0] };
  assert.equal(uptimePercent(days, NOW), 99.5);
  assert.equal(uptimePercent({}, NOW), null);
  assert.equal(uptimePercent(undefined, NOW), null);
  // days outside the 90-day window are ignored
  assert.equal(uptimePercent({ '2026-01-01': [86400, 86400], '2026-12-14': [100, 0] }, NOW), 100);
});

test('uptime is rounded down so downtime never shows as 100%', () => {
  assert.equal(formatUptime(100), '100%');
  assert.equal(formatUptime(99.999), '99.99%');
  assert.equal(formatUptime(99.5), '99.50%');
  assert.equal(formatUptime(null), null);
});

test('durations and relative times read naturally', () => {
  assert.equal(formatDuration(45), '45 seconds');
  assert.equal(formatDuration(60), '1 minute');
  assert.equal(formatDuration(14 * 60), '14 minutes');
  assert.equal(formatDuration(125 * 60), '2 h 5 min');
  assert.equal(formatDuration(27 * 3600), '1 d 3 h');
  assert.equal(timeAgo(NOW - 30_000, NOW), 'just now');
  assert.equal(timeAgo(NOW - 3 * MIN, NOW), '3 minutes ago');
  assert.equal(timeAgo(NOW - 3 * 60 * MIN, NOW), '3 hours ago');
});

test('incident list: newest first, ongoing kept, old ones dropped', () => {
  const history = {
    incidents: [
      { id: 'a', check: 'website', name: 'Website', start: iso(NOW - 100 * DAY), end: iso(NOW - 100 * DAY + 5 * MIN) },
      { id: 'b', check: 'data', name: 'Data service', start: iso(NOW - 10 * DAY), end: iso(NOW - 10 * DAY + 14 * MIN) },
      { id: 'c', check: 'website', name: 'Website', start: iso(NOW - 20 * MIN), end: null },
    ],
  };
  const list = recentIncidents(history, NOW);
  assert.deepEqual(list.map((i) => i.id), ['c', 'b']);
  assert.equal(list[0].ongoing, true);
  assert.equal(list[0].seconds, 20 * 60);
  assert.equal(list[1].seconds, 14 * 60);
  assert.deepEqual(recentIncidents(null, NOW), []);
});
