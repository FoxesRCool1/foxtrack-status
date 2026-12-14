// Pure: recognise a status feed by its shape, then judge it for one dependency.
// Normalised feed: { overall, parts:[{key,name,group,state}], incidents:[...], maintenances:[...] }
// where an incident is { title, impact, startedAt, url, severe, keys:[component keys it names] }.

const SEVERITY = { ok: 0, maintenance: 1, degraded: 2, outage: 3 };
const worst = (a, b) => (SEVERITY[b] > SEVERITY[a] ? b : a);

const STATUSPAGE_COMPONENT = { operational: 'ok', degraded_performance: 'degraded', partial_outage: 'degraded', major_outage: 'outage', under_maintenance: 'maintenance' };
const STATUSPAGE_INDICATOR = { none: 'ok', minor: 'degraded', major: 'outage', critical: 'outage', maintenance: 'maintenance' };
const BETTERSTACK = { operational: 'ok', degraded: 'degraded', downtime: 'outage', maintenance: 'maintenance' };
const INSTATUS = { UP: 'ok', HASISSUES: 'degraded', UNDERMAINTENANCE: 'maintenance' };
const SEVERE = /major|critical|downtime/i;
const CLOSED = ['resolved', 'postmortem', 'completed'];

function statuspage(j) {
  const groups = new Map(j.components.filter((c) => c.group).map((c) => [c.id, c.name]));
  const parts = j.components.filter((c) => !c.group).map((c) => ({
    key: c.id ?? c.name, name: c.name, group: groups.get(c.group_id), state: STATUSPAGE_COMPONENT[c.status] ?? 'ok',
  }));
  const item = (i) => ({
    title: i.name, impact: i.impact, startedAt: i.started_at ?? i.created_at, url: i.shortlink,
    severe: SEVERE.test(i.impact ?? ''), keys: (i.components ?? []).map((c) => c.id ?? c.name),
  });
  return {
    overall: STATUSPAGE_INDICATOR[j.status.indicator] ?? 'ok',
    parts,
    incidents: (j.incidents ?? []).filter((i) => !CLOSED.includes(i.status)).map(item),
    maintenances: (j.scheduled_maintenances ?? []).filter((m) => m.status === 'in_progress').map(item),
  };
}

function betterStack(j, now) {
  const rows = (type) => j.included.filter((r) => r.type === type).map((r) => r.attributes);
  // Sections ("Production", "Sandbox") play the role of groups; the same part can appear in each.
  const sections = new Map(j.included.filter((r) => r.type === 'status_page_section').map((r) => [String(r.id), r.attributes.name]));
  const parts = rows('status_page_resource')
    .filter((a) => BETTERSTACK[a.status])
    .map((a) => ({ key: `${a.status_page_section_id}/${a.public_name}`, name: a.public_name, group: sections.get(String(a.status_page_section_id)), state: BETTERSTACK[a.status] }));
  // A finished report keeps ends_at null and is only marked by aggregate_state "resolved".
  const incidents = rows('status_report')
    .filter((a) => a.report_type !== 'maintenance' && a.aggregate_state !== 'resolved' && (!a.ends_at || Date.parse(a.ends_at) > now))
    .map((a) => ({ title: a.title, impact: a.aggregate_state, startedAt: a.starts_at, severe: SEVERE.test(a.aggregate_state ?? ''), keys: [] }));
  return { overall: BETTERSTACK[j.data.attributes.aggregate_state], parts, incidents, maintenances: [] };
}

function instatus(j) {
  const incidents = j.activeIncidents.map((i) => ({
    title: i.name, impact: i.impact, startedAt: i.started, url: i.url, severe: SEVERE.test(i.impact ?? ''), keys: [],
  }));
  return { overall: INSTATUS[j.page.status], parts: [], incidents, maintenances: [] };
}

/** Returns a normalised feed, or null when the JSON is not a shape we know. `now` is epoch ms. */
export function parseFeed(j, now) {
  if (!j || typeof j !== 'object') return null;
  if (Array.isArray(j.components) && STATUSPAGE_INDICATOR[j.status?.indicator]) return statuspage(j);
  if (STATUSPAGE_INDICATOR[j.status?.indicator]) return { overall: STATUSPAGE_INDICATOR[j.status.indicator], parts: [], incidents: [], maintenances: [] };
  if (BETTERSTACK[j.data?.attributes?.aggregate_state] && Array.isArray(j.included)) return betterStack(j, now);
  if (INSTATUS[j.page?.status] && Array.isArray(j.activeIncidents)) return instatus(j);
  return null;
}

/** Judge a normalised feed for one dependency config. */
export function evaluate(dep, feed) {
  const rx = (list) => (list ?? []).map((s) => new RegExp(s, 'i'));
  const include = rx(dep.include), exclude = rx(dep.exclude), group = dep.group && new RegExp(dep.group, 'i');
  const relevant = (p) => (!group || (p.group && group.test(p.group)))
    && (!include.length || include.some((r) => r.test(p.name)))
    && !exclude.some((r) => r.test(p.name));

  let parts = feed.parts.filter(relevant);
  if (feed.parts.length && !parts.length) {
    if (dep.onNoMatch === 'unknown') return { state: 'unknown', parts: [], incidents: [], note: 'Could not find the expected parts in the feed' };
    parts = feed.parts;
  }
  const keys = new Set(parts.map((p) => p.key));
  const touches = (i) => i.keys.some((k) => keys.has(k));
  const counts = (i) => (i.keys.length ? touches(i) : dep.incidentsWithoutComponents !== false);

  let state = parts.length ? parts.reduce((s, p) => worst(s, p.state), 'ok') : feed.overall;
  const incidents = feed.incidents.filter(counts);
  for (const i of incidents) state = worst(state, i.severe ? 'outage' : 'degraded');
  if (feed.maintenances.some(touches)) state = worst(state, 'maintenance');

  return {
    state,
    parts: parts.map(({ name, state }) => ({ name, state })),
    incidents: incidents.map((i) => ({ title: i.title, impact: i.impact ?? '', startedAt: i.startedAt, url: i.url ?? dep.url })),
  };
}

/** Try the feeds in order; the first recognised one wins. Never reports an outage because of our own failure to read. */
export async function resolveDependency(dep, fetchJson, now) {
  const base = { id: dep.id, name: dep.name, affects: dep.affects, url: dep.url, fetchedAt: new Date(now).toISOString() };
  for (const feedUrl of dep.feeds) {
    let feed;
    try {
      feed = parseFeed(await fetchJson(feedUrl), now);
    } catch {
      continue;
    }
    if (feed) return { feedUrl, result: { ...base, ...evaluate(dep, feed) } };
  }
  return { feedUrl: null, result: { ...base, state: 'unknown', parts: [], incidents: [], note: 'Could not read the status feed' } };
}
