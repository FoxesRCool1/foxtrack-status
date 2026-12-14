import {
  HISTORY_DAYS, dayBars, formatDuration, formatUptime, headline, isStale, leadingBlankDays,
  recentIncidents, timeAgo, uptimePercent,
} from './view.js';

const REFRESH_MS = 60_000;
const INCIDENTS_SHOWN = 6;

const $ = (id) => document.getElementById(id);
const SVG_NS = 'http://www.w3.org/2000/svg';

/** Tiny DOM builder. Text always goes in as text, never as HTML (feed titles are third-party). */
function h(tag, props = {}, ...children) {
  const el = document.createElement(tag);
  for (const [key, value] of Object.entries(props)) {
    if (value == null || value === false) continue;
    if (key === 'class') el.className = value;
    else if (key === 'data') Object.assign(el.dataset, value);
    else el.setAttribute(key, value);
  }
  el.append(...children.flat().filter((c) => c != null && c !== false));
  return el;
}

const ICON_PATHS = {
  check: 'M4.5 12.5l5 5 10-11',
  alert: 'M12 5v8.5 M12 18.5v.5',
  cross: 'M6 6l12 12 M18 6L6 18',
  clock: 'M12 3.5a8.5 8.5 0 1 0 0 17a8.5 8.5 0 0 0 0-17 M12 7.5V12l3 2',
  question: 'M9 9.2a3 3 0 1 1 4.6 2.5c-1 .7-1.6 1.3-1.6 2.5 M12 18.5v.5',
  dash: 'M6 12h12',
  dots: 'M6 12h.01 M12 12h.01 M18 12h.01',
};
function icon(name) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2.6');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(SVG_NS, 'path');
  path.setAttribute('d', ICON_PATHS[name]);
  svg.append(path);
  return svg;
}

const LEVEL_ICON = { ok: 'check', problems: 'alert', down: 'cross', stale: 'clock', unknown: 'question', empty: 'dots', loading: 'dots' };

// English page, but respect the visitor's 12/24-hour habit when their locale is English.
const locale = navigator.language?.startsWith('en') ? navigator.language : 'en-GB';
const fmtTime = new Intl.DateTimeFormat(locale, { hour: 'numeric', minute: '2-digit' });
const fmtDay = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short' });
const fmtYear = new Intl.DateTimeFormat(locale, { year: 'numeric' });
const fmtDayLong = new Intl.DateTimeFormat(locale, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const fmtFull = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const sameLocalDay = (a, b) => new Date(a).toDateString() === new Date(b).toDateString();

let data = { status: null, history: null, failed: false };

async function getJson(name) {
  const response = await fetch(`data/${name}?t=${Math.floor(Date.now() / 30_000)}`, { cache: 'no-store' });
  if (response.status === 404) return null;
  if (!response.ok) throw new Error(`${name}: HTTP ${response.status}`);
  return response.json();
}

async function load() {
  try {
    const [status, history] = await Promise.all([getJson('status.json'), getJson('history.json')]);
    data = { status, history, failed: false };
  } catch (error) {
    // Keep showing what we have; staleness takes over if this keeps failing.
    console.warn('Could not refresh status data', error);
    data.failed = true;
  }
  render();
}

function render() {
  const now = Date.now();
  const { status, history } = data;
  $('sample-ribbon').hidden = !status?.sample;
  renderHeadline(status, now);
  renderChecks(status, history, now);
  renderDependencies(status, now);
  renderIncidents(history, now);
  renderFootnotes(status, history);
}

function renderHeadline(status, now) {
  let head = headline(status, now);
  if (!status && data.failed) {
    head = { level: 'unknown', title: 'Can’t load status', detail: 'The status data could not be loaded. Check your connection and reload the page.' };
  }
  $('hero').dataset.level = head.level;
  $('seal').replaceChildren(icon(LEVEL_ICON[head.level]));
  $('headline').textContent = head.title;
  $('headline-detail').textContent = head.detail;
  document.title = head.level === 'empty' ? 'FoxTrack Status' : `${head.title} · FoxTrack Status`;

  const checkedAt = Date.parse(status?.checkedAt ?? '');
  if (Number.isFinite(checkedAt)) {
    const when = sameLocalDay(checkedAt, now) ? fmtTime.format(checkedAt) : fmtFull.format(checkedAt);
    $('headline-meta').replaceChildren(
      'Last checked ',
      h('time', { datetime: new Date(checkedAt).toISOString() }, `${timeAgo(checkedAt, now)}, at ${when}`),
    );
  } else {
    $('headline-meta').textContent = '';
  }
}

const CHECK_STATE = {
  up: { tone: 'ok', icon: 'check', label: 'Working' },
  failing: { tone: 'warn', icon: 'alert', label: 'Rechecking' },
  down: { tone: 'bad', icon: 'cross', label: 'Down' },
  unknown: { tone: 'quiet', icon: 'question', label: 'Not checked' },
};

function statePill({ tone, icon: iconName, label }) {
  return h('span', { class: 'state', data: { tone } }, icon(iconName), label);
}

function renderChecks(status, history, now) {
  const box = $('checks');
  const checks = status?.checks ?? [];
  if (status?.intervalMinutes) $('foxtrack-note').textContent = `Checked every ${status.intervalMinutes} minutes`;
  if (!checks.length) {
    box.replaceChildren(h('p', { class: 'empty' }, 'Nothing has been checked yet.'));
    return;
  }
  const stale = isStale(status, now);
  box.replaceChildren(...checks.map((check) => {
    const days = history?.days?.[check.id];
    const bars = dayBars(days, now);
    const uptime = formatUptime(uptimePercent(days, now));
    const blank = leadingBlankDays(bars);
    // Label the blank stretch so it does not read as a gap. Width is set below; fitGapLabels()
    // moves the words under the strip when the stretch is too narrow to hold them.
    const gapLabel = blank > 0 ? h('span', { class: 'gap-label', 'aria-hidden': 'true' }, h('span', {}, 'Not monitored')) : null;
    if (gapLabel) gapLabel.style.width = `${(100 * blank) / bars.length}%`;
    const badDays = bars.filter((b) => b.kind === 'minor' || b.kind === 'major').length;

    // When the data is old we no longer know the state, so do not show it as current.
    const state = stale ? { tone: 'quiet', icon: 'clock', label: 'Out of date' } : (CHECK_STATE[check.state] ?? CHECK_STATE.unknown);
    let fine = null;
    if (!stale && check.state === 'down' && check.since) fine = `for ${formatDuration((now - Date.parse(check.since)) / 1000)}`;
    else if (!stale && check.state === 'up' && Number.isFinite(check.latencyMs)) fine = `answered in ${Math.round(check.latencyMs)} ms`;
    else if (!stale && check.detail && check.state !== 'up') fine = check.detail;

    const summary = uptime
      ? `${check.name}: ${uptime} uptime over the monitored part of the last ${HISTORY_DAYS} days, ${badDays} day${badDays === 1 ? '' : 's'} with downtime.`
      : `${check.name}: no history yet.`;

    return h('article', { class: 'check' },
      h('div', { class: 'check-top' },
        h('div', {},
          h('h3', {}, check.name),
          h('p', { class: 'check-desc' }, check.description)),
        h('div', { class: 'check-side' },
          statePill(state),
          fine && h('span', { class: 'check-fine' }, fine))),
      h('div', { class: 'bars', role: 'img', 'aria-label': summary },
        bars.map((bar) => h('span', { class: 'bar', data: { kind: bar.kind, date: bar.date, down: String(bar.down) } })),
        gapLabel),
      h('div', { class: 'bars-foot' },
        h('span', {}, blank > 0 && h('span', { class: 'gap-note' }, 'Not monitored \u00b7 '), `${HISTORY_DAYS} days ago`),
        h('span', { class: 'uptime' }, uptime ? [h('strong', {}, uptime), ' uptime'] : 'No history yet'),
        h('span', {}, 'Today')));
  }));
  fitGapLabels();
}

/** Show "Not monitored" on the blank stretch when it fits there, otherwise just under it. */
function fitGapLabels() {
  for (const check of document.querySelectorAll('.check')) {
    const label = check.querySelector('.gap-label');
    if (!label) continue;
    check.classList.toggle('gap-below', label.firstElementChild.offsetWidth > label.clientWidth);
  }
}
window.addEventListener('resize', fitGapLabels);
document.fonts?.ready.then(fitGapLabels);

const DEP_STATE = {
  ok: { tone: 'ok', icon: 'check', label: 'No problems' },
  degraded: { tone: 'warn', icon: 'alert', label: 'Problems reported' },
  outage: { tone: 'bad', icon: 'cross', label: 'Outage reported' },
  maintenance: { tone: 'quiet', icon: 'dash', label: 'Maintenance' },
  unknown: { tone: 'quiet', icon: 'question', label: 'Unknown' },
};
const PART_WORD = { degraded: 'degraded', outage: 'outage', maintenance: 'under maintenance' };
const safeUrl = (url) => (typeof url === 'string' && /^https:\/\//.test(url) ? url : null);

function renderDependencies(status, now) {
  const box = $('dependencies');
  const dependencies = status?.dependencies ?? [];
  if (!dependencies.length) {
    box.replaceChildren(h('p', { class: 'empty' }, 'No provider information yet.'));
    return;
  }
  const stale = isStale(status, now);
  box.replaceChildren(...dependencies.map((dep) => {
    const state = stale ? { tone: 'quiet', icon: 'clock', label: 'Out of date' } : (DEP_STATE[dep.state] ?? DEP_STATE.unknown);
    const details = [];
    if (!stale) {
      for (const part of dep.parts ?? []) {
        if (PART_WORD[part.state]) details.push(h('li', {}, part.name, h('span', { class: 'what' }, ` — ${PART_WORD[part.state]}`)));
      }
      for (const incident of dep.incidents ?? []) {
        const url = safeUrl(incident.url);
        details.push(h('li', {}, url ? h('a', { href: url, rel: 'noopener' }, incident.title) : incident.title));
      }
      if (dep.state === 'unknown') {
        details.push(h('li', {}, h('span', { class: 'what' }, dep.note ?? 'Their status page could not be read. This says nothing about whether the service works.')));
      }
    }
    const url = safeUrl(dep.url);
    return h('div', { class: 'dep' },
      h('div', { class: 'dep-name' }, url ? h('a', { href: url, rel: 'noopener' }, dep.name) : dep.name),
      h('p', { class: 'dep-affects' }, dep.affects),
      statePill(state),
      details.length ? h('ul', { class: 'dep-detail' }, details) : null);
  }));
}

let showAllIncidents = false;

function renderIncidents(history, now) {
  const box = $('incidents');
  const incidents = recentIncidents(history, now);
  if (!incidents.length) {
    const since = Date.parse(history?.monitoringSince ?? '');
    const recent = Number.isFinite(since) && now - since < HISTORY_DAYS * 86_400_000;
    const text = !history ? 'No history yet.'
      : recent ? `No incidents since monitoring began on ${fmtDay.format(since)} ${fmtYear.format(since)}.`
      : `No incidents in the last ${HISTORY_DAYS} days.`;
    box.replaceChildren(h('div', { class: 'card' }, h('p', { class: 'empty' }, text)));
    return;
  }
  const shown = showAllIncidents ? incidents : incidents.slice(0, INCIDENTS_SHOWN);
  const items = shown.map((incident) => {
    const length = formatDuration(incident.seconds);
    const what = incident.ongoing
      ? [`${incident.name} is down `, h('span', { class: 'ongoing' }, `— ongoing, ${length} so far`)]
      : `${incident.name} was down for ${length}`;
    const endText = incident.ongoing ? 'now'
      : sameLocalDay(incident.startMs, incident.endMs) ? fmtTime.format(incident.endMs) : fmtFull.format(incident.endMs);
    return h('li', { class: 'incident' },
      h('div', { class: 'incident-date' },
        h('time', { datetime: incident.start }, fmtDay.format(incident.startMs)),
        h('small', {}, fmtYear.format(incident.startMs))),
      h('div', {},
        h('p', { class: 'incident-what' }, what),
        h('p', { class: 'incident-when' }, `${fmtTime.format(incident.startMs)} – ${endText}${incident.reason ? ` · ${incident.reason}` : ''}`),
        incident.context?.length ? h('p', { class: 'incident-context' }, `Reported by providers at the time: ${incident.context.join('; ')}`) : null));
  });
  const more = incidents.length > shown.length
    ? h('button', { class: 'more', type: 'button' }, `Show all ${incidents.length} incidents`)
    : null;
  more?.addEventListener('click', () => { showAllIncidents = true; render(); });
  box.replaceChildren(h('div', { class: 'card' }, h('ol', { class: 'incident-list' }, items), more));
}

function renderFootnotes(status, history) {
  const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
  const since = Date.parse(history?.monitoringSince ?? '');
  const sinceText = Number.isFinite(since) ? ` Monitoring began on ${fmtDay.format(since)} ${fmtYear.format(since)}.` : '';
  $('timezone-note').textContent = `Times are in your time zone${zone ? ` (${zone})` : ''}; each bar is one UTC day.${sinceText}`;
}

/* One shared tooltip for every day bar: hover with a mouse, tap or drag on a phone. */
const tip = $('tip');
let activeBar = null;
function showTip(bar) {
  if (bar === activeBar) return;
  hideTip();
  activeBar = bar;
  bar.classList.add('is-active');
  const { kind, date, down } = bar.dataset;
  const text = kind === 'none' ? 'Not monitored'
    : kind === 'ok' ? 'No downtime'
    : `Down for ${formatDuration(Number(down))}`;
  tip.replaceChildren(h('b', {}, fmtDayLong.format(new Date(`${date}T00:00:00Z`))), h('span', {}, text));
  tip.hidden = false;
  const box = bar.getBoundingClientRect();
  const width = tip.offsetWidth;
  const left = Math.min(Math.max(8, box.left + box.width / 2 - width / 2), document.documentElement.clientWidth - width - 8);
  tip.style.left = `${left + window.scrollX}px`;
  tip.style.top = `${box.top + window.scrollY - tip.offsetHeight - 8}px`;
}
function hideTip() {
  activeBar?.classList.remove('is-active');
  activeBar = null;
  tip.hidden = true;
}
function barAt(event) {
  const el = document.elementFromPoint(event.clientX, event.clientY);
  if (el?.classList.contains('bar')) return el;
  // In the 1-2px gap between bars, or just above/below: stay on the nearest bar in that row.
  const row = el?.closest?.('.bars');
  if (!row) return null;
  return [...row.querySelectorAll('.bar')].find((b) => b.getBoundingClientRect().right >= event.clientX) ?? null;
}
document.addEventListener('pointermove', (event) => {
  const bar = barAt(event);
  if (bar) showTip(bar); else if (event.pointerType === 'mouse') hideTip();
});
document.addEventListener('pointerdown', (event) => {
  const bar = barAt(event);
  if (bar) showTip(bar); else hideTip();
});
document.addEventListener('scroll', hideTip, { passive: true });

/* FoxTrack's mark and icon are cached by the monitor. The mark sits beside the name, which always shows. */
const logo = $('brand-logo');
const useLogo = () => { logo.hidden = false; };
if (logo.complete && logo.naturalWidth) useLogo(); else logo.addEventListener('load', useLogo);
const appIcon = new Image();
appIcon.addEventListener('load', () => {
  const link = $('favicon');
  link.type = 'image/png';
  link.href = appIcon.src;
  document.head.append(h('link', { rel: 'apple-touch-icon', href: appIcon.src }));
});
appIcon.src = 'assets/icon-192.png';

$('seal').replaceChildren(icon('dots'));
load();
setInterval(load, REFRESH_MS);
// Re-render between fetches so "3 minutes ago" and the out-of-date rule keep moving.
setInterval(render, 20_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) load(); });
