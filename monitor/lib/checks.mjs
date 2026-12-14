// Pure helpers: turn one HTTP response into ok / fail / inconclusive.

export const checkUrl = (check, cfg) => check.url.replace('{supabase}', cfg.supabase.url);

// Without a key, keyed checks are judged by the laxer `expectWithoutKey` rule.
export const ruleFor = (check, hasKey) => (check.supabaseKey && !hasKey && check.expectWithoutKey) || check.expect;

export function keyHeaders(check, key) {
  if (!check.supabaseKey || !key) return {};
  // Legacy JWT keys also go in Authorization; new sb_publishable_ keys are not JWTs.
  return key.startsWith('eyJ') ? { apikey: key, authorization: `Bearer ${key}` } : { apikey: key };
}

export function judge(rule, { status, body, cfMitigated }) {
  // A Cloudflare bot challenge aimed at the CI runner says nothing about the site itself.
  if (cfMitigated) return { outcome: 'inconclusive', reason: 'Cloudflare challenge', detail: 'Cloudflare challenge' };
  // Without the public key the gateway refuses us before the service is reached: no verdict.
  if (rule.inconclusive?.includes(status)) return { outcome: 'inconclusive', reason: 'Public key not available', detail: 'Public key not available' };
  const fail = (reason) => ({ outcome: 'fail', reason, detail: reason });
  const statusOk = rule.status?.includes(status) ?? status < rule.statusBelow;
  if (!statusOk) return fail(`HTTP ${status}`);
  if (rule.bodyIncludes && !body.includes(rule.bodyIncludes)) return fail('Expected page content missing');
  return { outcome: 'ok', detail: `HTTP ${status}` };
}
