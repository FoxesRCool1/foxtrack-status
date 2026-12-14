// Pure helpers for finding Supabase's public (publishable / anon) key in the site's JS bundles.

const CANDIDATE = /sb_[a-z]+_[A-Za-z0-9_-]{20,}|eyJ[\w-]+\.eyJ[\w-]+\.[\w-]+/g;

function acceptable(key, projectRef) {
  // Only publishable keys; sb_secret_* and anything else is never accepted.
  if (key.startsWith('sb_')) return key.startsWith('sb_publishable_');
  try {
    const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
    return payload.role === 'anon' && payload.ref === projectRef;
  } catch {
    return false;
  }
}

/** files: [{url, text}]. Returns the best acceptable key or null. */
export function extractKey(files, { projectRef, url }) {
  const found = files.flatMap(({ text }) =>
    [...text.matchAll(CANDIDATE)].map((m) => ({ key: m[0], nearUrl: text.includes(url) })),
  ).filter((c) => acceptable(c.key, projectRef));
  return (found.find((c) => c.nearUrl) ?? found[0])?.key ?? null;
}

/** Same-origin <script src> and <link rel="modulepreload" href> URLs of a page. */
export function assetUrls(html, base) {
  const origin = new URL(base).origin;
  const urls = new Set();
  for (const [tag, name] of html.matchAll(/<(script|link)\b[^>]*>/gi)) {
    const script = name.toLowerCase() === 'script';
    if (!script && !/rel=["']?modulepreload/i.test(tag)) continue;
    const ref = tag.match(new RegExp(`\\s${script ? 'src' : 'href'}=["']([^"']+)["']`, 'i'))?.[1];
    if (!ref) continue;
    const u = new URL(ref, base);
    if (u.origin === origin) urls.add(u.href);
  }
  return [...urls];
}
