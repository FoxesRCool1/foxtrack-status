# Repo map: foxtrack-status
Generated: 2026-12-30 15:58 · at commit `7b20294` on `agent/add-this-repo-s-codebase-map-7e02` · 25 source files
Refresh: run `/data/OpenBot/Shared/bin/repo-map build` in a session worktree after a merge to the work branch, and commit the result. Read this before scanning the repo.

## root (1)
- `package.json` — package: foxtrack-status · scripts: preview, test

## monitor (9)
- `monitor/lib/args.mjs` — Tiny CLI parser: --flag, --name value.
- `monitor/lib/checks.mjs` — Pure helpers: turn one HTTP response into ok / fail / inconclusive.
- `monitor/lib/engine.mjs` — The run has no network of its own: control URL and every check failed to answer.
- `monitor/lib/feeds.mjs` — Pure: recognise a status feed by its shape, then judge it for one dependency.
- `monitor/lib/io.mjs` — Load all three data files over defaults. Throws (and so writes nothing) if any is corrupt.
- `monitor/lib/key.mjs` — files: [{url, text}]. Returns the best acceptable key or null.
- `monitor/lib/probe.mjs` — Probe one check. Never throws: network errors are a `fail`.
- `monitor/run.mjs` — exports: KEY_RETRY_MS, args, log, sec
- `monitor/squash.mjs` — exports: store, now, due

## scripts (3)
- `scripts/build-site.mjs` — exports: brand
- `scripts/make-sample.mjs` — exports: args, arg, out, scenario
- `scripts/serve.mjs` — exports: root, port, types, path

## site (4)
- `site/index.html`
- `site/js/app.js` — Tiny DOM builder. Text always goes in as text, never as HTML (feed titles are third-party).
- `site/js/view.js` — A day with less downtime than this is drawn amber, otherwise red.
- `site/styles.css` — styles

## test (8)
- `test/build-site.test.mjs` — tests
- `test/checks.test.mjs` — tests
- `test/e2e.test.mjs` — tests
- `test/engine.test.mjs` — tests
- `test/feeds.test.mjs` — tests
- `test/key.test.mjs` — tests
- `test/page.test.mjs` — tests
- `test/view.test.mjs` — tests
