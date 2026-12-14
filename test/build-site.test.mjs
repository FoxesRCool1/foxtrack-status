import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const script = new URL('../scripts/build-site.mjs', import.meta.url).pathname;
const tmp = () => mkdtempSync(join(tmpdir(), 'ft-build-'));
const build = (data, out, site) => execFileSync(process.execPath, [script, '--data', data, '--out', out, '--site', site]);

function makeSite() {
  const site = tmp();
  mkdirSync(join(site, 'assets'));
  writeFileSync(join(site, 'index.html'), '<html></html>');
  writeFileSync(join(site, 'assets', 'logo-header-light.png'), 'from-site');
  return site;
}

test('copies site, data json and brand without overwriting site assets', () => {
  const [site, data, out] = [makeSite(), tmp(), join(tmp(), 'out')];
  mkdirSync(join(data, 'brand'));
  writeFileSync(join(data, 'status.json'), '{"a":1}');
  writeFileSync(join(data, 'history.json'), '{"b":2}');
  writeFileSync(join(data, 'brand', 'logo-header-light.png'), 'from-data');
  writeFileSync(join(data, 'brand', 'icon-192.png'), 'icon');
  build(data, out, site);
  assert.equal(readFileSync(join(out, 'index.html'), 'utf8'), '<html></html>');
  assert.equal(readFileSync(join(out, 'data', 'status.json'), 'utf8'), '{"a":1}');
  assert.equal(readFileSync(join(out, 'data', 'history.json'), 'utf8'), '{"b":2}');
  assert.equal(readFileSync(join(out, 'assets', 'logo-header-light.png'), 'utf8'), 'from-site');
  assert.equal(readFileSync(join(out, 'assets', 'icon-192.png'), 'utf8'), 'icon');
  assert.equal(existsSync(join(out, '.nojekyll')), true);
});

test('still builds when the data dir is empty', () => {
  const [site, data, out] = [makeSite(), tmp(), join(tmp(), 'out')];
  build(data, out, site);
  assert.equal(existsSync(join(out, 'index.html')), true);
  assert.equal(existsSync(join(out, 'data', 'status.json')), false);
});
