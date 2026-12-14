// Pure run logic. All times are epoch milliseconds, passed in by the caller; nothing here
// touches the clock, the network or the disk. Functions mutate the store they are given.

export const DAY_MS = 86_400_000;
const GAP_MS = 30 * 60_000; // longer than this between runs = monitoring gap
const KEEP_DAYS = 120, KEEP_INCIDENT_DAYS = 400, MAX_INCIDENTS = 300, SQUASH_EVERY_DAYS = 7;

const iso = (ms) => new Date(ms).toISOString();
const dayKey = (ms) => iso(ms).slice(0, 10);
const compact = (ms) => iso(ms).replace(/[-:]|\.\d+/g, '');

export const newStore = () => ({
  status: { version: 1, checkedAt: null, intervalMinutes: 5, checks: [], dependencies: [] },
  history: { version: 1, monitoringSince: null, days: {}, incidents: [] },
  state: { lastRunAt: null, failures: {}, firstFailureAt: {}, key: null, squashedAt: null },
});

/** The run has no network of its own: control URL and every check failed to answer. */
export const isInconclusiveRun = (control, results) =>
  control.outcome === 'fail' && Object.values(results).every((r) => r.outcome !== 'ok');

export const squashDue = (state, now) => !state.squashedAt || now - Date.parse(state.squashedAt) > SQUASH_EVERY_DAYS * DAY_MS;

/** One line per dependency part that is not ok, e.g. "Supabase: Auth degraded". */
export function contextLines(dependencies) {
  return dependencies.flatMap((d) => {
    const bad = d.parts.filter((p) => p.state !== 'ok').map((p) => `${d.name}: ${p.name} ${p.state}`);
    if (bad.length || d.state === 'ok' || d.state === 'unknown') return bad;
    return [`${d.name}: ${d.state}`];
  });
}

/** Add seconds to the per-day buckets of a check, splitting at UTC midnight. */
function addSpan(history, id, from, to, monitored, down) {
  const days = (history.days[id] ??= {});
  for (let a = from; a < to;) {
    const end = Math.min(to, (Math.floor(a / DAY_MS) + 1) * DAY_MS);
    const bucket = (days[dayKey(a)] ??= [0, 0]);
    if (monitored) bucket[0] += (end - a) / 1000;
    if (down) bucket[1] += (end - a) / 1000;
    a = end;
  }
}

function syncChecks(store, cfg, now) {
  const old = store.status.checks;
  store.status.checks = cfg.checks.map((c) => ({
    state: 'unknown', since: iso(now), lastCheckedAt: null, latencyMs: null, detail: '',
    ...old.find((o) => o.id === c.id),
    id: c.id, name: c.name, description: c.description, critical: c.critical,
  }));
}

/**
 * Count the interval [p, t] since the previous conclusive run. A check that was down stays
 * monitored-and-down; otherwise the interval counts as up unless it is a monitoring gap.
 * Runs before this run's results are applied, so `state` is still the previous run's.
 */
export function accountInterval(store, results, p, t) {
  const { history, status } = store;
  history.monitoringSince ??= iso(t);
  for (const c of status.checks) {
    (history.days[c.id] ??= {})[dayKey(t)] ??= [0, 0];
    const down = c.state === 'down';
    if (p == null || (!down && results[c.id]?.outcome === 'inconclusive')) continue;
    if (down || t - p <= GAP_MS) addSpan(history, c.id, p, t, true, down);
  }
}

/**
 * Apply one probe result at time `at`. `runAt` is the run's own time (first probe); downtime
 * before it is already counted by accountInterval, downtime after it is added here.
 */
export function applyResult(store, cfg, check, res, at, { runAt, context }) {
  if (res.outcome === 'inconclusive') return;
  const { history, state } = store;
  const c = store.status.checks.find((x) => x.id === check.id);
  const wasDown = c.state === 'down';
  Object.assign(c, { lastCheckedAt: iso(at), latencyMs: res.latencyMs ?? null, detail: res.detail });

  if (res.outcome === 'ok') {
    state.failures[c.id] = 0;
    delete state.firstFailureAt[c.id];
    if (wasDown) {
      const open = history.incidents.find((i) => i.check === c.id && !i.end);
      if (open) open.end = iso(at);
      if (at > runAt) addSpan(history, c.id, runAt, at, true, true);
    }
    if (wasDown || c.state === 'unknown') c.since = iso(at);
    c.state = 'up';
    return;
  }

  const failures = (state.failures[c.id] = (state.failures[c.id] ?? 0) + 1);
  const first = (state.firstFailureAt[c.id] ??= iso(at));
  if (wasDown) return;
  if (failures >= cfg.failuresToDown) {
    const start = Date.parse(first);
    history.incidents.unshift({ id: `${c.id}-${compact(start)}`, check: c.id, name: c.name, start: first, end: null, reason: res.reason, context });
    if (start < runAt) addSpan(history, c.id, start, runAt, false, true);
    Object.assign(c, { state: 'down', since: first });
  } else {
    if (c.state === 'unknown') c.since = iso(at);
    c.state = 'failing';
  }
}

export function prune(history, now) {
  const oldestDay = dayKey(now - KEEP_DAYS * DAY_MS);
  for (const days of Object.values(history.days)) {
    for (const day of Object.keys(days)) if (day < oldestDay) delete days[day];
  }
  const cutoff = now - KEEP_INCIDENT_DAYS * DAY_MS;
  history.incidents = history.incidents.filter((i) => !i.end || Date.parse(i.end) >= cutoff).slice(0, MAX_INCIDENTS);
}

/**
 * Apply a whole run. `rounds` is [{at, results}]: the first round is the initial probe at `t`,
 * an optional second one is the confirmation probe of the checks that failed.
 */
export function applyRun(store, cfg, { t, rounds, dependencies }) {
  const { status, state, history } = store;
  syncChecks(store, cfg, t);
  const p = state.lastRunAt ? Date.parse(state.lastRunAt) : null;
  accountInterval(store, rounds[0].results, p, t);
  const context = contextLines(dependencies);
  for (const { at, results } of rounds) {
    for (const check of cfg.checks) if (results[check.id]) applyResult(store, cfg, check, results[check.id], at, { runAt: t, context });
  }
  Object.assign(status, { checkedAt: iso(t), intervalMinutes: cfg.intervalMinutes, dependencies });
  state.lastRunAt = iso(t);
  prune(history, t);
}
