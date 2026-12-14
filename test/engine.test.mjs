import test from 'node:test';
import assert from 'node:assert/strict';
import { applyRun, contextLines, isInconclusiveRun, newStore, prune, squashDue, DAY_MS } from '../monitor/lib/engine.mjs';

const T = (s) => Date.parse(s);
const cfg = { intervalMinutes: 5, failuresToDown: 2, checks: [{ id: 'a', name: 'A', description: 'd', critical: true }] };
const ok = { outcome: 'ok', latencyMs: 20, detail: 'HTTP 200' };
const fail = (reason = 'HTTP 503') => ({ outcome: 'fail', reason, detail: reason, latencyMs: 20 });
const inconclusive = { outcome: 'inconclusive', reason: 'Cloudflare challenge', detail: 'x' };

// One run: [[time, result], ...]; the first entry is the run time, a second entry is the confirm probe.
function run(store, rounds, dependencies = []) {
  applyRun(store, cfg, { t: T(rounds[0][0]), dependencies, rounds: rounds.map(([at, r]) => ({ at: T(at), results: { a: r } })) });
  return store;
}
const check = (s) => s.status.checks[0];
const downTotal = (s) => Object.values(s.history.days.a).reduce((n, [, d]) => n + d, 0);

test('one failure then success never opens an incident', () => {
  const s = newStore();
  run(s, [['2026-12-14T10:00:00Z', ok]]);
  run(s, [['2026-12-14T10:05:00Z', fail()], ['2026-12-14T10:05:45Z', ok]]);
  assert.equal(check(s).state, 'up');
  assert.equal(s.history.incidents.length, 0);
  assert.equal(s.state.failures.a, 0);
});

test('two consecutive failures in one run open an incident starting at the first failure', () => {
  const s = newStore();
  run(s, [['2026-12-14T10:00:00Z', ok]]);
  run(s, [['2026-12-14T10:05:00Z', fail('Timed out after 15 s')], ['2026-12-14T10:05:45Z', fail('Timed out after 15 s')]]);
  assert.equal(check(s).state, 'down');
  assert.equal(check(s).since, '2026-12-14T10:05:00.000Z');
  const [inc] = s.history.incidents;
  assert.deepEqual({ ...inc, context: undefined }, {
    id: 'a-20261214T100500Z', check: 'a', name: 'A', start: '2026-12-14T10:05:00.000Z', end: null, reason: 'Timed out after 15 s', context: undefined,
  });
});

test('failing across runs: state is failing after one, down after two, start is the FIRST failure', () => {
  const s = newStore();
  run(s, [['2026-12-14T10:00:00Z', ok]]);
  run(s, [['2026-12-14T10:05:00Z', fail('HTTP 500')]]);
  assert.equal(check(s).state, 'failing');
  assert.equal(check(s).since, '2026-12-14T10:00:00.000Z'); // keeps the up state's since
  run(s, [['2026-12-14T10:10:00Z', fail('HTTP 503')]]);
  assert.equal(check(s).state, 'down');
  assert.equal(s.history.incidents[0].start, '2026-12-14T10:05:00.000Z');
  assert.equal(s.history.incidents[0].reason, 'HTTP 503');
  assert.equal(downTotal(s), 300); // 10:05 -> 10:10 is counted when the incident opens
});

test('recovery closes the incident at the recovery time', () => {
  const s = newStore();
  run(s, [['2026-12-14T10:00:00Z', ok]]);
  run(s, [['2026-12-14T10:05:00Z', fail()], ['2026-12-14T10:05:45Z', fail()]]);
  run(s, [['2026-12-14T10:10:00Z', fail()]]);
  assert.equal(s.history.incidents[0].end, null);
  run(s, [['2026-12-14T10:15:00Z', ok]]);
  assert.equal(s.history.incidents[0].end, '2026-12-14T10:15:00.000Z');
  assert.equal(check(s).state, 'up');
  assert.equal(check(s).since, '2026-12-14T10:15:00.000Z');
});

test('inconclusive changes nothing; a never-seen check stays unknown', () => {
  const s = newStore();
  run(s, [['2026-12-14T10:00:00Z', inconclusive]]);
  assert.equal(check(s).state, 'unknown');
  assert.equal(check(s).lastCheckedAt, null);
  run(s, [['2026-12-14T10:05:00Z', ok]]);
  const before = structuredClone(check(s));
  run(s, [['2026-12-14T10:10:00Z', inconclusive]]);
  assert.deepEqual(check(s), before);
  assert.equal(s.history.days.a['2026-12-14'][0], 300); // the inconclusive interval is not counted
});

test('a whole run is inconclusive only when control and every check fail', () => {
  const down = { outcome: 'fail' };
  assert.equal(isInconclusiveRun(down, { a: fail(), b: fail() }), true);
  assert.equal(isInconclusiveRun(down, { a: fail(), b: inconclusive }), true);
  assert.equal(isInconclusiveRun(down, { a: fail(), b: ok }), false);
  assert.equal(isInconclusiveRun({ outcome: 'ok' }, { a: fail(), b: fail() }), false);
});

test('first run sets monitoringSince and creates today with [0,0]', () => {
  const s = run(newStore(), [['2026-12-14T10:00:00Z', ok]]);
  assert.equal(s.history.monitoringSince, '2026-12-14T10:00:00.000Z');
  assert.deepEqual(s.history.days.a, { '2026-12-14': [0, 0] });
});

test('day accounting splits across UTC midnight', () => {
  const s = newStore();
  run(s, [['2026-12-14T23:58:00Z', ok]]);
  run(s, [['2026-12-15T00:03:00Z', ok]]);
  assert.deepEqual(s.history.days.a, { '2026-12-14': [120, 0], '2026-12-15': [180, 0] });
});

test('a gap over 30 minutes is not counted while up, but is counted while down', () => {
  const up = newStore();
  run(up, [['2026-12-14T10:00:00Z', ok]]);
  run(up, [['2026-12-14T12:00:00Z', ok]]);
  assert.deepEqual(up.history.days.a['2026-12-14'], [0, 0]);

  const down = newStore();
  run(down, [['2026-12-14T10:00:00Z', fail()], ['2026-12-14T10:00:45Z', fail()]]);
  run(down, [['2026-12-14T12:00:00Z', fail()]]);
  assert.deepEqual(down.history.days.a['2026-12-14'], [7200, 7200]);
});

test('sum of downSeconds equals the incident length, across midnight', () => {
  const s = newStore();
  run(s, [['2026-12-14T23:40:00Z', ok]]);
  run(s, [['2026-12-14T23:45:00Z', fail()], ['2026-12-14T23:45:45Z', fail()]]);
  for (const m of ['23:50', '23:55']) run(s, [[`2026-12-14T${m}:00Z`, fail()]]);
  for (const m of ['00:00', '00:05']) run(s, [[`2026-12-15T${m}:00Z`, fail()]]);
  run(s, [['2026-12-15T00:10:00Z', ok]]);
  const [inc] = s.history.incidents;
  assert.equal(inc.end, '2026-12-15T00:10:00.000Z');
  assert.equal(downTotal(s), (Date.parse(inc.end) - Date.parse(inc.start)) / 1000);
  assert.deepEqual(s.history.days.a['2026-12-14'][1], 900);
  assert.deepEqual(s.history.days.a['2026-12-15'][1], 600);
});

test('failuresToDown 1: recovery on the confirm probe still balances the books', () => {
  const s = newStore();
  const one = { ...cfg, failuresToDown: 1 };
  const go = (rounds) => applyRun(s, one, { t: T(rounds[0][0]), dependencies: [], rounds: rounds.map(([at, r]) => ({ at: T(at), results: { a: r } })) });
  go([['2026-12-14T10:00:00Z', ok]]);
  go([['2026-12-14T10:05:00Z', fail()], ['2026-12-14T10:05:45Z', ok]]);
  const [inc] = s.history.incidents;
  assert.equal(inc.end, '2026-12-14T10:05:45.000Z');
  assert.equal(downTotal(s), 45);
});

test('incident context lists dependency parts that are not ok', () => {
  const deps = [
    { name: 'Supabase', state: 'degraded', parts: [{ name: 'Auth', state: 'degraded' }, { name: 'Storage', state: 'ok' }] },
    { name: 'Lovable', state: 'degraded', parts: [] },
    { name: 'Polar', state: 'unknown', parts: [] },
  ];
  assert.deepEqual(contextLines(deps), ['Supabase: Auth degraded', 'Lovable: degraded']);
  const s = newStore();
  run(s, [['2026-12-14T10:00:00Z', fail()], ['2026-12-14T10:00:45Z', fail()]], deps);
  assert.deepEqual(s.history.incidents[0].context, ['Supabase: Auth degraded', 'Lovable: degraded']);
});

test('pruning drops old days, long-closed incidents, and caps incidents', () => {
  const now = T('2026-12-14T00:00:00Z');
  const day = (n) => new Date(now - n * DAY_MS).toISOString().slice(0, 10);
  const at = (n) => new Date(now - n * DAY_MS).toISOString();
  const history = {
    days: { a: { [day(130)]: [1, 0], [day(119)]: [1, 0], [day(0)]: [1, 0] } },
    incidents: [
      { id: 'open-old', end: null }, { id: 'recent', end: at(10) }, { id: 'ancient', end: at(401) },
    ],
  };
  prune(history, now);
  assert.deepEqual(Object.keys(history.days.a), [day(119), day(0)]);
  assert.deepEqual(history.incidents.map((i) => i.id), ['open-old', 'recent']);

  history.incidents = Array.from({ length: 305 }, (_, i) => ({ id: `i${i}`, end: at(1) }));
  prune(history, now);
  assert.equal(history.incidents.length, 300);
  assert.equal(history.incidents[0].id, 'i0'); // newest first, so the oldest are dropped
});

test('squash is due when never done or older than 7 days', () => {
  const now = T('2026-12-14T00:00:00Z');
  assert.equal(squashDue({ squashedAt: null }, now), true);
  assert.equal(squashDue({ squashedAt: '2026-12-10T00:00:00Z' }, now), false);
  assert.equal(squashDue({ squashedAt: '2026-12-06T00:00:00Z' }, now), true);
});
