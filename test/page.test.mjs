import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const html = readFileSync(new URL('../site/index.html', import.meta.url), 'utf8');

test('page text: section titles and footer', () => {
  assert.match(html, /<h2 id="h-deps">Core Services<\/h2>/);
  assert.doesNotMatch(html, /Services FoxTrack relies on/);
  assert.doesNotMatch(html, /From each provider/);
  assert.doesNotMatch(html, /separate hosting from FoxTrack/);
});

test('page markup: no eyebrow label above the headline', () => {
  assert.doesNotMatch(html, /<p class="eyebrow">/);
  assert.doesNotMatch(html, /class="eyebrow"/);
});
