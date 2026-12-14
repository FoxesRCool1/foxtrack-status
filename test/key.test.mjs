import test from 'node:test';
import assert from 'node:assert/strict';
import { assetUrls, extractKey } from '../monitor/lib/key.mjs';

const REF = 'cyifamyotqkwcjbbpnhq';
const URL_ = `https://${REF}.supabase.co`;
const target = { projectRef: REF, url: URL_ };
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const jwt = (payload) => `${b64({ alg: 'HS256', typ: 'JWT' })}.${b64(payload)}.c2lnbmF0dXJlLWJ5dGVz`;
const file = (text, url = 'https://foxtrack.studio/a.js') => ({ url, text });

test('accepts an anon JWT for this project', () => {
  const key = jwt({ role: 'anon', ref: REF });
  assert.equal(extractKey([file(`createClient("${URL_}","${key}")`)], target), key);
});

test('rejects service_role JWTs, anon JWTs of another project, and garbage', () => {
  assert.equal(extractKey([file(jwt({ role: 'service_role', ref: REF }))], target), null);
  assert.equal(extractKey([file(jwt({ role: 'anon', ref: 'otherproject' }))], target), null);
  assert.equal(extractKey([file('eyJhbGciOi.eyJub3Rqc29u.sig-sig-sig')], target), null);
});

test('accepts sb_publishable_ and never sb_secret_', () => {
  const pub = 'sb_publishable_' + 'A1b2C3d4E5f6G7h8I9j0K1';
  const secret = 'sb_secret_' + 'Z9y8X7w6V5u4T3s2R1q0P9';
  assert.equal(extractKey([file(`a="${pub}"`)], target), pub);
  assert.equal(extractKey([file(`a="${secret}"`)], target), null);
  assert.equal(extractKey([file(`a="${secret}";b="${pub}"`)], target), pub);
});

test('prefers a key from a file that also contains the project URL', () => {
  const other = jwt({ role: 'anon', ref: REF, n: 1 });
  const mine = jwt({ role: 'anon', ref: REF, n: 2 });
  assert.equal(extractKey([file(`x="${other}"`), file(`u="${URL_}";k="${mine}"`)], target), mine);
  assert.equal(extractKey([file(`x="${other}"`), file('nothing')], target), other);
});

test('assetUrls collects same-origin scripts and modulepreloads only', () => {
  const html = `<html><head>
    <script type="module" crossorigin src="/assets/index-abc.js"></script>
    <link rel="modulepreload" href="/assets/vendor.js">
    <link href="/assets/chunk.js" rel="modulepreload" crossorigin>
    <link rel="stylesheet" href="/assets/style.css">
    <script src="https://cdn.example.com/x.js"></script>
    <script>inline()</script></head></html>`;
  assert.deepEqual(assetUrls(html, 'https://foxtrack.studio/'), [
    'https://foxtrack.studio/assets/index-abc.js', 'https://foxtrack.studio/assets/vendor.js', 'https://foxtrack.studio/assets/chunk.js',
  ]);
});
