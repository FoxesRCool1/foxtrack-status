#!/usr/bin/env node
// Assemble the Pages artifact: site/ + data JSON + cached brand images.
import { cp, mkdir, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from '../monitor/lib/args.mjs';

const { data, out, site = new URL('../site', import.meta.url).pathname } = parseArgs(process.argv.slice(2));
if (typeof data !== 'string' || typeof out !== 'string') {
  console.error('usage: build-site.mjs --data <dir> --out <dir> [--site <dir>]');
  process.exit(1);
}

await cp(site, out, { recursive: true });
await mkdir(join(out, 'data'), { recursive: true });
// status.json may not exist yet; the page then shows "no data yet".
for (const file of ['status.json', 'history.json']) {
  await cp(join(data, file), join(out, 'data', file)).catch((err) => {
    if (err.code !== 'ENOENT') throw err;
  });
}
const brand = await readdir(join(data, 'brand')).catch(() => []);
await mkdir(join(out, 'assets'), { recursive: true });
// force: false keeps any file the site already ships in assets/.
for (const file of brand) await cp(join(data, 'brand', file), join(out, 'assets', file), { force: false });
await writeFile(join(out, '.nojekyll'), '');
console.log(`built ${out}`);
