#!/usr/bin/env node
// Writes made-up status.json and history.json for previewing the page.
// The output is flagged `"sample": true`, which makes the page show a
// "Sample data" ribbon. Never point --out at the real data branch.
//
//   node scripts/make-sample.mjs --out .sample/data [--scenario ok|problems|down|stale] [--now ISO]

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2);
const arg = (name, fallback) => (args.includes(name) ? args[args.indexOf(name) + 1] : fallback);
const out = arg('--out', '.sample/data');
const scenario = arg('--scenario', 'ok');
const now = Date.parse(arg('--now', new Date().toISOString()));

const MIN = 60_000;
const DAY = 86_400_000;
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
const checkedAt = scenario === 'stale' ? now - 3 * 60 * MIN : now - 3 * MIN;
const monitoringSince = now - 58 * DAY - 5 * 60 * MIN; // so the first month of bars is blank

const checks = [
  { id: 'website', name: 'Website', description: 'The FoxTrack app loads in your browser', critical: true, latencyMs: 212 },
  { id: 'signin', name: 'Sign-in', description: 'Logging in and staying logged in', critical: false, latencyMs: 148 },
  { id: 'data', name: 'Data service', description: 'Loading and saving your orders, filament and printers', critical: true, latencyMs: 187 },
];

// [check, days ago, minutes long, reason, context]
const past = [
  ['website', 41.3, 9, 'HTTP 503', ['Lovable: Hosting degraded']],
  ['data', 23.6, 47, 'HTTP 503', ['Supabase: Database degraded']],
  ['signin', 23.6, 52, 'HTTP 503', ['Supabase: Auth degraded']],
  ['website', 6.2, 4, 'Timed out after 15 s', []],
];
const incidents = past.map(([check, daysAgo, minutes, reason, context]) => {
  const start = now - daysAgo * DAY;
  return { check, start, end: start + minutes * MIN, reason, context };
});
if (scenario === 'down') incidents.push({ check: 'website', start: checkedAt - 17 * MIN, end: null, reason: 'HTTP 502', context: ['Lovable: Hosting outage'] });
if (scenario === 'problems') incidents.push({ check: 'signin', start: checkedAt - 26 * MIN, end: null, reason: 'HTTP 503', context: ['Supabase: Auth degraded'] });

const days = {};
for (const check of checks) {
  const perDay = {};
  for (let dayStart = Math.floor(monitoringSince / DAY) * DAY; dayStart <= checkedAt; dayStart += DAY) {
    const from = Math.max(dayStart, monitoringSince);
    const to = Math.min(dayStart + DAY, checkedAt);
    let down = 0;
    for (const incident of incidents) {
      if (incident.check !== check.id) continue;
      down += Math.max(0, Math.min(to, incident.end ?? checkedAt) - Math.max(from, incident.start));
    }
    perDay[iso(dayStart).slice(0, 10)] = [Math.round((to - from) / 1000), Math.round(down / 1000)];
  }
  days[check.id] = perDay;
}

const open = (id) => incidents.find((incident) => incident.check === id && incident.end == null);
const status = {
  sample: true,
  version: 1,
  checkedAt: iso(checkedAt),
  intervalMinutes: 5,
  checks: checks.map((check) => {
    const incident = open(check.id);
    return {
      ...check,
      state: incident ? 'down' : 'up',
      since: iso(incident ? incident.start : monitoringSince),
      lastCheckedAt: iso(checkedAt),
      latencyMs: incident ? null : check.latencyMs,
      detail: incident ? incident.reason : 'HTTP 200',
    };
  }),
  dependencies: [
    { id: 'supabase', name: 'Supabase', affects: 'Sign-in, your saved data and file uploads', url: 'https://status.supabase.com', state: 'ok', parts: ['API Gateway', 'Auth', 'Database', 'Storage'].map((name) => ({ name, state: 'ok' })), incidents: [] },
    { id: 'lovable', name: 'Lovable', affects: 'Loading the FoxTrack app itself', url: 'https://status.lovable.dev', state: 'ok', parts: [{ name: 'Hosting', state: 'ok' }], incidents: [] },
    { id: 'cloudflare', name: 'Cloudflare', affects: 'Reaching foxtrack.studio from your network', url: 'https://www.cloudflarestatus.com', state: 'ok', parts: [{ name: 'CDN/Cache', state: 'ok' }, { name: 'Authoritative DNS', state: 'ok' }], incidents: [] },
    { id: 'polar', name: 'Polar', affects: 'Subscriptions and payments', url: 'https://status.polar.sh', state: 'ok', parts: [{ name: 'API', state: 'ok' }, { name: 'Checkout', state: 'ok' }], incidents: [] },
    { id: 'resend', name: 'Resend', affects: 'Emails from FoxTrack, such as sign-in links and receipts', url: 'https://resend-status.com', state: 'ok', parts: [{ name: 'Email API', state: 'ok' }], incidents: [] },
    { id: 'shopify', name: 'Shopify', affects: 'Syncing orders from your Shopify store', url: 'https://www.shopifystatus.com', state: 'unknown', parts: [], incidents: [], note: 'Their status page could not be read. This says nothing about whether the service works.' },
  ].map((dep) => ({ ...dep, fetchedAt: iso(checkedAt) })),
};
const dep = (id) => status.dependencies.find((d) => d.id === id);
if (scenario === 'problems') {
  Object.assign(dep('supabase'), {
    state: 'degraded',
    parts: [{ name: 'API Gateway', state: 'ok' }, { name: 'Auth', state: 'degraded' }, { name: 'Database', state: 'ok' }, { name: 'Storage', state: 'ok' }],
    incidents: [{ title: 'Elevated error rates on Auth', impact: 'minor', startedAt: iso(checkedAt - 31 * MIN), url: 'https://status.supabase.com' }],
  });
  Object.assign(dep('polar'), { state: 'maintenance', parts: [{ name: 'API', state: 'ok' }, { name: 'Checkout', state: 'maintenance' }] });
}
if (scenario === 'down') {
  Object.assign(dep('lovable'), {
    state: 'outage',
    parts: [{ name: 'Hosting', state: 'outage' }],
    incidents: [{ title: 'Published apps are unreachable', impact: 'major', startedAt: iso(checkedAt - 20 * MIN), url: 'https://status.lovable.dev' }],
  });
}

const history = {
  sample: true,
  version: 1,
  monitoringSince: iso(monitoringSince),
  days,
  incidents: incidents
    .sort((a, b) => b.start - a.start)
    .map((incident) => ({
      id: `${incident.check}-${iso(incident.start).replace(/[-:]/g, '')}`,
      check: incident.check,
      name: checks.find((check) => check.id === incident.check).name,
      start: iso(incident.start),
      end: incident.end ? iso(incident.end) : null,
      reason: incident.reason,
      context: incident.context,
    })),
};

mkdirSync(out, { recursive: true });
writeFileSync(join(out, 'status.json'), JSON.stringify(status, null, 2));
writeFileSync(join(out, 'history.json'), JSON.stringify(history));
console.log(`Sample data (${scenario}) written to ${out}`);
