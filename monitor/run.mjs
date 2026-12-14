#!/usr/bin/env node
// One monitoring run: probe, confirm failures, update the JSON files in --data.
import { readFile } from 'node:fs/promises';
import { applyRun, isInconclusiveRun } from './lib/engine.mjs';
import { resolveDependency } from './lib/feeds.mjs';
import { parseArgs } from './lib/args.mjs';
import { loadStore, saveStore } from './lib/io.mjs';
import { cacheBrand, discoverKey, fetchJson, probeCheck, probeControl } from './lib/probe.mjs';

const KEY_RETRY_MS = 3_600_000; // search the site's bundles for the key at most hourly

const args = parseArgs(process.argv.slice(2));
const log = (msg) => console.log(`[monitor] ${msg}`);
const sec = () => Math.floor(Date.now() / 1000) * 1000; // whole seconds keep day totals exact
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  if (typeof args.data !== 'string') throw new Error('usage: run.mjs --data <dir> [--config file] [--no-delay]');
  const cfg = JSON.parse(await readFile(args.config ?? new URL('../config/monitor.json', import.meta.url), 'utf8'));
  const store = await loadStore(args.data);
  const t = sec();

  let key = cfg.supabase.publishableKey || store.state.key?.value || null;
  const searchedAt = Date.parse(store.state.keySearchedAt ?? '');
  const maySearch = !cfg.supabase.publishableKey && !(t - searchedAt < KEY_RETRY_MS);
  const learnKey = async () => {
    store.state.keySearchedAt = new Date(t).toISOString();
    const found = await discoverKey(cfg);
    log(found ? 'found a publishable key in the site bundles' : 'no publishable key found; keyed checks run without it');
    if (found) store.state.key = { value: found, foundAt: new Date(t).toISOString() };
    return found;
  };
  if (!key && maySearch) key = await learnKey();

  const probeAll = async (checks) => Object.fromEntries(await Promise.all(checks.map(async (c) => [c.id, await probeCheck(c, cfg, key)])));
  const [control, results, resolved] = await Promise.all([
    probeControl(cfg),
    probeAll(cfg.checks),
    Promise.all(cfg.dependencies.map((d) => resolveDependency(d, (u) => fetchJson(u, cfg), t))),
  ]);

  if (isInconclusiveRun(control, results)) {
    log('control URL and every check failed: this runner has no network. Nothing written.');
    return;
  }

  // The key may have been rotated: look again, then re-probe only the keyed checks that were refused.
  const refused = cfg.checks.filter((c) => c.supabaseKey && [401, 403].includes(results[c.id].status));
  if (refused.length && store.state.key && maySearch) {
    const fresh = await learnKey();
    if (fresh && fresh !== key) {
      key = fresh;
      Object.assign(results, await probeAll(refused));
    }
  }

  // Confirm failures once before believing them (a check that is already down is not re-probed).
  const stateOf = (c) => store.status.checks.find((x) => x.id === c.id)?.state;
  const rounds = [{ at: t, results }];
  const retry = cfg.checks.filter((c) => results[c.id].outcome === 'fail' && stateOf(c) !== 'down');
  if (retry.length) {
    log(`confirming ${retry.map((c) => c.id).join(', ')}`);
    if (!args.noDelay) await sleep(cfg.confirmDelaySeconds * 1000);
    rounds.push({ at: sec(), results: await probeAll(retry) });
  }

  const dependencies = resolved.map((r) => r.result);
  applyRun(store, cfg, { t, rounds, dependencies });
  await saveStore(args.data, store);

  for (const c of store.status.checks) log(`${c.id}: ${c.state} (${c.detail})`);
  for (const { feedUrl, result } of resolved) {
    log(`${result.id}: ${result.state} via ${feedUrl ?? 'no feed'}; relevant parts: ${result.parts.map((p) => p.name).join(', ') || '(none)'}${result.note ? ` [${result.note}]` : ''}`);
  }
  await cacheBrand(cfg, args.data, log);
}

main().catch((err) => {
  console.error(`[monitor] ${err.message}`);
  process.exit(1);
});
