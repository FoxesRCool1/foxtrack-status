// The only network code: probes, feed fetches, key discovery, brand download.
import { existsSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { checkUrl, judge, keyHeaders, ruleFor } from './checks.mjs';
import { assetUrls, extractKey } from './key.mjs';

const MAX_ASSETS = 12, MAX_ASSET_BYTES = 8_000_000, MAX_BRAND_BYTES = 1_000_000;
const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

const get = (url, cfg, init = {}) =>
  fetch(url, { ...init, signal: AbortSignal.timeout(cfg.timeoutMs), headers: { 'user-agent': cfg.userAgent, ...init.headers } });

/** Probe one check. Never throws: network errors are a `fail`. */
export async function probeCheck(check, cfg, key) {
  const started = Date.now();
  const rule = ruleFor(check, Boolean(key));
  try {
    const res = await get(checkUrl(check, cfg), cfg, { method: check.method ?? 'GET', headers: keyHeaders(check, key) });
    const body = rule.bodyIncludes ? await res.text() : (await res.body?.cancel(), '');
    const verdict = judge(rule, { status: res.status, body, cfMitigated: res.headers.has('cf-mitigated') });
    return { ...verdict, status: res.status, latencyMs: Date.now() - started };
  } catch (err) {
    const reason = err.name === 'TimeoutError' ? `Timed out after ${cfg.timeoutMs / 1000} s` : 'Connection failed';
    return { outcome: 'fail', reason, detail: reason, status: null, latencyMs: null };
  }
}

export async function probeControl(cfg) {
  try {
    const res = await get(cfg.controlUrl, cfg);
    await res.body?.cancel();
    return { outcome: res.ok ? 'ok' : 'fail' };
  } catch {
    return { outcome: 'fail' };
  }
}

export async function fetchJson(url, cfg) {
  const res = await get(url, cfg, { headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  return res.json();
}

/** Find the public key in the live site's bundles. Returns null on any trouble. */
export async function discoverKey(cfg) {
  const { keySourceUrl } = cfg.supabase;
  const text = async (url) => {
    try {
      const body = await (await get(url, cfg)).text();
      return { url, text: body.length > MAX_ASSET_BYTES ? '' : body };
    } catch {
      return { url, text: '' };
    }
  };
  const page = await text(keySourceUrl);
  const assets = await Promise.all(assetUrls(page.text, keySourceUrl).slice(0, MAX_ASSETS).map(text));
  return extractKey([page, ...assets], cfg.supabase);
}

/** Cache logo/icon copies so the page does not depend on the monitored site being up. */
export async function cacheBrand(cfg, dataDir, log) {
  for (const { from, to } of cfg.brand) {
    const dest = join(dataDir, 'brand', to);
    if (existsSync(dest)) continue;
    try {
      const res = await get(from, cfg);
      const buf = Buffer.from(await res.arrayBuffer());
      if (!res.ok || buf.length >= MAX_BRAND_BYTES || !buf.subarray(0, 8).equals(PNG_MAGIC)) throw new Error('not a small PNG');
      await mkdir(dirname(dest), { recursive: true });
      await writeFile(dest, buf);
      log(`brand: saved ${to}`);
    } catch (err) {
      log(`brand: could not fetch ${from} (${err.message})`);
    }
  }
}
