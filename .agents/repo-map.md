# Repo map: foxtrack-status
Generated: 2026-12-30 16:01 · at commit `fbeee40` on `agent/add-this-repo-s-codebase-map-7e02` · 25 source files
Refresh: run `/data/OpenBot/Shared/bin/repo-map build` in a session worktree after a merge to the work branch, and commit the result. Read this before scanning the repo.

## root (1)
- `package.json` — package: foxtrack-status · scripts: preview, test

## monitor (9)
- `monitor/lib/args.mjs` — Tiny CLI parser: --flag, --name value.
- `monitor/lib/checks.mjs` — Pure helpers: turn one HTTP response into ok / fail / inconclusive.
- `monitor/lib/engine.mjs` — Pure run logic: interval accounting, incident tracking, pruning, and squash scheduling.
- `monitor/lib/feeds.mjs` — Pure: recognise a status feed by its shape, then judge it for one dependency.
- `monitor/lib/io.mjs` — Store persistence: loads all three data files over defaults (throwing if corrupt) and writes JSON atomically (`writeJson`, `saveStore`).
- `monitor/lib/key.mjs` — Pure helpers to find Supabase's publishable key in JS bundles (`extractKey`, `assetUrls`).
- `monitor/lib/probe.mjs` — Network code: probes checks and control URL, fetches JSON feeds, discovers key, caches brand images.
- `monitor/run.mjs` — CLI entry: runs one monitoring pass (probe, confirm failures, update data files, cache brand images).
- `monitor/squash.mjs` — CLI entry: prints true and stamps `state.json` when the `data` branch is due its weekly squash.

## scripts (3)
- `scripts/build-site.mjs` — CLI entry: assembles the static Pages artifact from `site/`, data JSON, and cached brand images.
- `scripts/make-sample.mjs` — CLI entry: writes sample `status.json` and `history.json` (`sample: true`) for local preview.
- `scripts/serve.mjs` — CLI entry: minimal local static file server for previewing a built site.

## site (4)
- `site/index.html`
- `site/js/app.js` — Status page client script: loads JSON, renders checks/providers/incidents, tooltips, and tiny DOM builder.
- `site/js/view.js` — Pure display logic for the status page (no DOM or clock): headlines, staleness, day bars, uptime, incidents.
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
