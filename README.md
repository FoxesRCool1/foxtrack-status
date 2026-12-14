# foxtrack-status

Public status page for [FoxTrack](https://foxtrack.studio), served at **status.foxtrack.studio**.

It runs entirely on GitHub (Actions + Pages). It does not use FoxTrack's hosting (Lovable/Cloudflare) or
database (Supabase), so it stays up when they are down. No secrets, no paid services, no npm dependencies.

## What it shows

- **One headline**: *All working*, *Some problems* or *FoxTrack is down*, with the time of the last check.
  If the last check is older than 30 minutes the page says *Status is out of date* instead of showing green.
  That rule runs in the visitor's browser, so it still works when the checks themselves have stopped.
- **FoxTrack itself**: website, sign-in and data service, each with a bar per day for the last 90 days and an
  uptime percentage. Days before monitoring began are blank and are left out of the percentage.
- **Services FoxTrack relies on**: Supabase, Lovable, Cloudflare, Polar, Resend and Shopify, read from their
  public status feeds, with what each one affects. Only the parts listed in `config/monitor.json` count.
  A feed that cannot be read shows *Unknown*, never *Down*. While FoxTrack's own checks pass, only a provider
  *outage* turns the headline to *Some problems*; a minor provider issue keeps *All working* with one short
  line naming the provider, and its row still shows the problem.
- **Past incidents**: what, start, end and length, written automatically.

## How it works

```
.github/workflows/monitor.yml   every 5 minutes on main: check -> save -> publish
monitor/                        the checker (Node 22, no dependencies)
config/monitor.json             what is checked, and which provider parts matter
site/                           the static page (HTML, CSS, JS, fonts)
data branch                     status.json, history.json, state.json, brand/ (written by the workflow)
```

Each run of the **Status check** workflow:

1. Probes the three FoxTrack checks plus a control URL. If the control and every check fail, the runner
   itself has no network, and the run records nothing.
2. A check counts as **down only after two failed checks in a row**. When a check fails, the same run
   checks it again 45 seconds later, so a real outage shows within one run instead of two. One failure
   followed by a success never opens an incident. An incident starts at the first failed check and ends at
   the first good one.
3. Reads the provider status feeds.
4. Commits the results to the `data` branch and publishes `site/` plus the data with GitHub Pages.

The checks use health endpoints only and never read customer data:

| Check | Request | Counts as working |
| --- | --- | --- |
| Website | `GET https://foxtrack.studio/` | HTTP 200 |
| Sign-in | `GET <supabase>/auth/v1/health` | HTTP 200 |
| Data service | `GET <supabase>/rest/v1/changelog_entries?select=id&limit=0` | HTTP 200 (an empty list; reads no rows, but does reach the database) |

The two Supabase checks send FoxTrack's **publishable** key, the same public key the website ships to every
browser. The monitor finds it in the site's JavaScript, accepts it only if it is an `sb_publishable_…` key or
an `anon` key for this project, and caches it on the `data` branch. Without a key the gateway
answers 401 before the service is reached, so both checks then show *Not checked* rather than a hollow
*Working*; a 5xx still counts as a failure. To pin it instead, put it in
`supabase.publishableKey` in `config/monitor.json`. Never put any other key there.

The FoxTrack mark (`logo-header-light.png`) and icon are copied once from foxtrack.studio to `brand/` on the `data` branch and served
from Pages after that. Until the first successful copy the page shows a text wordmark.

### How often

`*/5 * * * *` is the shortest schedule GitHub allows. GitHub does not guarantee it: runs usually start a few
minutes late and are sometimes skipped when GitHub is busy. Expect a check every 5 to 15 minutes. The 30-minute
out-of-date rule is sized for that.

### GitHub pauses schedules on quiet repositories

GitHub switches off scheduled workflows after 60 days without repository activity. Once a week the workflow
re-enables itself through the API, which resets that timer. If it is ever paused anyway (GitHub emails the
owner), open **Actions → Status check → Enable workflow**. Meanwhile visitors see *Status is out of date*,
not a stale green page.

### Keeping the history small

- `history.json` holds one pair of numbers per check per day (seconds monitored, seconds down), 120 days at
  most, and incidents for about a year. It stays in the tens of kilobytes.
- The `data` branch gets a commit per run. Once a week the workflow replaces it with a single fresh commit
  (force-push to `data` only), so the repository does not grow without bound.

## Switching it on

Do these once, in this order.

1. **Make sure the repository is public** (GitHub Pages on the free plan needs that) and that this code is on
   `main`. Schedules only run from the default branch.
2. **Pages source.** Repository **Settings → Pages → Build and deployment → Source: GitHub Actions**.
3. **The one DNS record.** Where the DNS for `foxtrack.studio` is managed, add:

   | Type | Name | Target | Proxy |
   | --- | --- | --- | --- |
   | `CNAME` | `status` | `foxesrcool1.github.io` | off ("DNS only") |

   If the DNS is at Cloudflare, keep the orange cloud **off** for this record. Otherwise the status page would
   sit behind the same Cloudflare proxy as FoxTrack, and GitHub could not issue its certificate.
4. **Custom domain.** **Settings → Pages → Custom domain**: enter `status.foxtrack.studio`, **Save**. When the
   DNS check turns green, tick **Enforce HTTPS** (the certificate can take up to an hour).
5. **First run.** **Actions → Status check → Run workflow** (branch `main`). It creates the `data` branch,
   and the page is live when the run finishes. After that the schedule takes over.
6. **Check the first run's log** once. Under "Run checks" it prints, for each provider, which feed URL
   answered and which parts it treats as relevant. If a list looks wrong, edit `include` for that provider in
   `config/monitor.json`.

If the first deploy is rejected with a message about the `github-pages` environment, open **Settings →
Environments → github-pages** and allow the `main` branch.

## Configuration

Everything is in `config/monitor.json`.

- `checks`: `critical: true` means that check being down makes the headline *FoxTrack is down*; a
  non-critical check (sign-in) gives *Some problems*.
- `dependencies`: `feeds` are tried in order and the format is recognised from the JSON itself (Atlassian
  Statuspage, Better Stack, Instatus). `include` / `exclude` / `group` are case-insensitive patterns for the
  part names that can affect FoxTrack. Polar's feed lists every part twice (Production and Sandbox); `group` keeps Production only.
  Cloudflare only counts a short list of global services, so a data
  centre in maintenance never turns the page yellow. `affects` is the plain-words text on the page.

## Working on it

```sh
npm test            # all logic tests (also run in CI on every pull request)
npm run preview     # builds the page with SAMPLE data and serves it at http://127.0.0.1:4173
node scripts/make-sample.mjs --out .sample/data --scenario down   # ok | problems | down | stale
```

Sample data carries `"sample": true`, which puts a "Sample data" ribbon across the page. It is written to
`.sample/`, which is git-ignored. Real history only ever comes from the workflow.

To run the real checker by hand: `node monitor/run.mjs --data /tmp/status-data` (it needs network access to
the targets), then `node scripts/build-site.mjs --data /tmp/status-data --out _site`.

Fonts (Inter, Cormorant Garamond) are bundled in `site/fonts` under the SIL Open Font License.
