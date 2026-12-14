import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync, mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);
const KEY = 'sb_publishable_' + 'k'.repeat(24);
const fixture = (name) => readFileSync(new URL(`./fixtures/${name}.json`, import.meta.url), 'utf8');

const listen = (handler) => new Promise((resolve) => {
  const server = createServer(handler);
  server.listen(0, '127.0.0.1', () => resolve(server));
});
const base = (server) => `http://127.0.0.1:${server.address().port}`;
async function closedPort() {
  const s = await listen(() => {});
  const url = base(s);
  await new Promise((r) => s.close(r));
  return url;
}

// One local server plays the website, Supabase, the control URL and a status feed.
const world = () => listen((req, res) => {
  const { pathname } = new URL(req.url, 'http://x');
  const send = (status, body = '', type = 'text/plain') => { res.writeHead(status, { 'content-type': type }); res.end(body); };
  const keyed = req.headers.apikey === KEY;
  if (pathname === '/') return send(200, '<div id="root"></div><script type="module" src="/app.js"></script>', 'text/html');
  if (pathname === '/app.js') return send(200, `createClient("${base(res.req.socket.server)}/supabase","${KEY}")`);
  if (pathname === '/204') return send(204);
  if (pathname === '/supabase/auth/v1/health') return keyed ? send(200, '{}') : send(401);
  if (pathname === '/supabase/rest/v1/changelog_entries') return keyed ? send(200, '[]', 'application/json') : send(401);
  if (pathname === '/feed.json') return send(200, fixture('statuspage-supabase'), 'application/json');
  return send(404);
});

function config(site, dead) {
  const w = base(site);
  const checks = [
    { id: 'website', name: 'Website', description: 'w', critical: true, url: `${w}/`, expect: { status: [200], bodyIncludes: '<div id="root"' } },
    { id: 'signin', name: 'Sign-in', description: 's', critical: false, url: '{supabase}/auth/v1/health', supabaseKey: true, expect: { status: [200] }, expectWithoutKey: { statusBelow: 500 } },
    { id: 'data', name: 'Data service', description: 'd', critical: true, url: dead ? `${dead}/rest/v1/changelog_entries?select=id&limit=0` : '{supabase}/rest/v1/changelog_entries?select=id&limit=0', supabaseKey: true, expect: { status: [200] }, expectWithoutKey: { statusBelow: 500, inconclusive: [401, 403] } },
  ];
  return {
    intervalMinutes: 5, failuresToDown: 2, confirmDelaySeconds: 45, timeoutMs: 3000, userAgent: 'test/1', controlUrl: `${w}/204`,
    supabase: { projectRef: 'ref', url: `${w}/supabase`, publishableKey: '', keySourceUrl: `${w}/` },
    brand: [], checks,
    dependencies: [{ id: 'fake', name: 'Fake', affects: 'x', url: w, feeds: [`${w}/missing.json`, `${w}/feed.json`], include: ['^Auth$', '^Database$'], incidentsWithoutComponents: false }],
  };
}

async function monitor(dir, cfg) {
  const configPath = join(dir, 'config.json');
  writeFileSync(configPath, JSON.stringify(cfg));
  const env = { ...process.env, NO_PROXY: '127.0.0.1', no_proxy: '127.0.0.1' };
  delete env.NODE_USE_ENV_PROXY;
  const script = new URL('../monitor/run.mjs', import.meta.url).pathname;
  return run(process.execPath, [script, '--data', join(dir, 'data'), '--config', configPath, '--no-delay'], { env });
}
const read = (dir, file) => JSON.parse(readFileSync(join(dir, 'data', file), 'utf8'));

test('end to end: a dead check goes down with an open incident, then recovers', async () => {
  const site = await world();
  const dead = await closedPort();
  const dir = mkdtempSync(join(tmpdir(), 'ft-e2e-'));
  try {
    await monitor(dir, config(site, dead));
    let status = read(dir, 'status.json');
    const state = Object.fromEntries(status.checks.map((c) => [c.id, c.state]));
    assert.deepEqual(state, { website: 'up', signin: 'up', data: 'down' }); // signin up proves the key was discovered
    assert.equal(status.checks[2].detail, 'Connection failed');
    assert.equal(status.dependencies[0].state, 'degraded');
    assert.deepEqual(status.dependencies[0].parts.map((p) => p.name), ['Auth', 'Database']);
    assert.equal(read(dir, 'state.json').key.value, KEY);
    let history = read(dir, 'history.json');
    assert.equal(history.incidents.length, 1);
    assert.deepEqual(
      { check: history.incidents[0].check, end: history.incidents[0].end, reason: history.incidents[0].reason, context: history.incidents[0].context },
      { check: 'data', end: null, reason: 'Connection failed', context: ['Fake: Auth degraded'] },
    );

    await monitor(dir, config(site, null));
    status = read(dir, 'status.json');
    assert.deepEqual(status.checks.map((c) => c.state), ['up', 'up', 'up']);
    history = read(dir, 'history.json');
    assert.equal(history.incidents.length, 1);
    assert.match(history.incidents[0].end, /^\d{4}-\d\d-\d\dT/);
  } finally {
    site.close();
  }
});

test('end to end: a runner with no network writes nothing and exits 0', async () => {
  const site = await world();
  const dead = await closedPort();
  const dir = mkdtempSync(join(tmpdir(), 'ft-e2e-'));
  try {
    const cfg = config(site, dead);
    cfg.controlUrl = `${dead}/204`;
    cfg.checks.forEach((c) => { c.url = `${dead}/x`; });
    const { stdout } = await monitor(dir, cfg);
    assert.match(stdout, /no network/);
    assert.equal(existsSync(join(dir, 'data')), false);
  } finally {
    site.close();
  }
});

test('end to end: corrupt data makes the run exit 1 without touching the file', async () => {
  const site = await world();
  const dir = mkdtempSync(join(tmpdir(), 'ft-e2e-'));
  try {
    const history = join(dir, 'data', 'history.json');
    await run('mkdir', ['-p', join(dir, 'data')]);
    writeFileSync(history, '{ not json');
    await assert.rejects(monitor(dir, config(site, null)), (err) => err.code === 1);
    assert.equal(readFileSync(history, 'utf8'), '{ not json');
  } finally {
    site.close();
  }
});
