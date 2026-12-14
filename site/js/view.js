// Pure display logic for the status page. No DOM, no clock: every function
// takes `now` (ms since epoch) so the same code runs in the browser and in tests.

export const STALE_AFTER_MS = 30 * 60 * 1000;
export const HISTORY_DAYS = 90;
/** A day with less downtime than this is drawn amber, otherwise red. */
export const MAJOR_DOWNTIME_SECONDS = 30 * 60;

const DAY_MS = 86_400_000;

/** True when the last conclusive check is missing or older than 30 minutes. */
export function isStale(status, now) {
  const checkedAt = Date.parse(status?.checkedAt ?? '');
  return !Number.isFinite(checkedAt) || now - checkedAt > STALE_AFTER_MS;
}

/** "a, b and c" */
export function joinList(items) {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;
}

const lowerFirst = (text) => (text ? text[0].toLowerCase() + text.slice(1) : text);
// Check names are short nouns ("Website", "Sign-in"); lower-case them mid-sentence.
const midSentence = (names) => names.map((name, i) => (i === 0 ? name : lowerFirst(name)));

/** "45 seconds", "14 minutes", "2 h 5 min", "1 d 3 h" */
export function formatDuration(seconds) {
  const s = Math.max(0, Math.round(seconds));
  if (s < 60) return `${s} second${s === 1 ? '' : 's'}`;
  const minutes = Math.round(s / 60);
  if (minutes < 60) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    const rest = minutes % 60;
    return rest ? `${hours} h ${rest} min` : `${hours} hour${hours === 1 ? '' : 's'}`;
  }
  const days = Math.floor(hours / 24);
  const rest = hours % 24;
  return rest ? `${days} d ${rest} h` : `${days} day${days === 1 ? '' : 's'}`;
}

/** "just now", "3 minutes ago", "2 hours ago", "5 days ago" */
export function timeAgo(then, now) {
  const seconds = Math.max(0, Math.round((now - then) / 1000));
  if (seconds < 90) return 'just now';
  const minutes = Math.round(seconds / 60);
  if (minutes < 60) return `${minutes} minutes ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 48) return `${hours} hour${hours === 1 ? '' : 's'} ago`;
  const days = Math.round(hours / 24);
  return `${days} days ago`;
}

/**
 * The one headline of the page.
 * level: 'ok' | 'problems' | 'down' | 'stale' | 'unknown' | 'empty'
 */
export function headline(status, now) {
  const checkedAt = Date.parse(status?.checkedAt ?? '');
  if (!status || !Number.isFinite(checkedAt)) {
    return {
      level: 'empty',
      title: 'No checks yet',
      detail: 'Monitoring has not recorded its first check. Come back in a few minutes.',
    };
  }
  // Stale data wins over everything: an old green must never be shown as green.
  if (now - checkedAt > STALE_AFTER_MS) {
    return {
      level: 'stale',
      title: 'Status is out of date',
      detail: `The last check was ${timeAgo(checkedAt, now)}, so this page cannot say how FoxTrack is doing right now. Try foxtrack.studio directly.`,
    };
  }

  const checks = status.checks ?? [];
  const dependencies = status.dependencies ?? [];
  const down = checks.filter((c) => c.state === 'down');
  const notResponding = (list) => {
    const names = midSentence(list.map((c) => c.name));
    return `${joinList(names)} ${list.length === 1 ? 'is' : 'are'} not responding.`;
  };

  if (down.some((c) => c.critical)) {
    return { level: 'down', title: 'FoxTrack is down', detail: notResponding(down) };
  }

  // While FoxTrack's own checks pass, only a provider outage changes the headline. Providers
  // often carry minor issues for weeks that never touch FoxTrack; those get one short line.
  const outages = dependencies.filter((d) => d.state === 'outage');
  const minor = dependencies.filter((d) => d.state === 'degraded');
  const minorLine = minor.length
    ? `${joinList(minor.map((d) => d.name))} ${minor.length === 1 ? 'is reporting a minor issue' : 'are reporting minor issues'}.`
    : null;
  if (down.length || outages.length) {
    const sentences = [];
    if (down.length) sentences.push(notResponding(down));
    for (const d of outages) {
      sentences.push(`${d.name} is reporting an outage. That can affect ${lowerFirst(d.affects)}.`);
    }
    if (minorLine) sentences.push(minorLine);
    return { level: 'problems', title: 'Some problems', detail: sentences.join(' ') };
  }

  const known = checks.filter((c) => c.state !== 'unknown');
  if (!known.length) {
    return {
      level: 'unknown',
      title: 'Can’t tell right now',
      detail: 'The checks ran but could not get a clear answer. Try foxtrack.studio directly.',
    };
  }

  const sentences = [];
  const up = midSentence(known.map((c) => c.name));
  sentences.push(`${joinList(up)} ${up.length === 1 ? 'is' : 'are all'} responding.`);
  const failing = checks.filter((c) => c.state === 'failing');
  if (failing.length) {
    sentences.push(`${joinList(midSentence(failing.map((c) => c.name)))} failed one check just now and ${failing.length === 1 ? 'is' : 'are'} being checked again.`);
  }
  const unknown = checks.filter((c) => c.state === 'unknown');
  if (unknown.length) {
    sentences.push(`${joinList(midSentence(unknown.map((c) => c.name)))} could not be checked.`);
  }
  const maintenance = dependencies.filter((d) => d.state === 'maintenance');
  if (maintenance.length) {
    sentences.push(`${joinList(maintenance.map((d) => d.name))} ${maintenance.length === 1 ? 'has' : 'have'} maintenance in progress.`);
  }
  if (minorLine) sentences.push(minorLine);
  return { level: 'ok', title: 'All working', detail: sentences.join(' ') };
}

/** The last `count` UTC dates as YYYY-MM-DD, oldest first, ending today. */
export function lastDays(now, count = HISTORY_DAYS) {
  const todayStart = Math.floor(now / DAY_MS) * DAY_MS;
  return Array.from({ length: count }, (_, i) =>
    new Date(todayStart - (count - 1 - i) * DAY_MS).toISOString().slice(0, 10));
}

/**
 * One entry per day for the bar chart. `days` is { 'YYYY-MM-DD': [monitoredSeconds, downSeconds] }.
 * kind: 'none' (not monitored: drawn blank, never as "up") | 'ok' | 'minor' | 'major'
 */
export function dayBars(days, now, count = HISTORY_DAYS) {
  return lastDays(now, count).map((date) => {
    const [monitored = 0, down = 0] = days?.[date] ?? [];
    let kind = 'ok';
    if (!(monitored > 0)) kind = 'none';
    else if (down >= MAJOR_DOWNTIME_SECONDS) kind = 'major';
    else if (down > 0) kind = 'minor';
    return { date, kind, monitored, down: kind === 'none' ? 0 : down };
  });
}

/** How many days at the start of the strip were not monitored (the blank stretch on the left). */
export function leadingBlankDays(bars) {
  const first = bars.findIndex((bar) => bar.kind !== 'none');
  return first === -1 ? bars.length : first;
}

/** Uptime over the monitored part of the window, 0-100, or null when nothing was monitored. */
export function uptimePercent(days, now, count = HISTORY_DAYS) {
  let monitored = 0;
  let down = 0;
  for (const bar of dayBars(days, now, count)) {
    monitored += bar.monitored;
    down += Math.min(bar.down, bar.monitored);
  }
  if (monitored <= 0) return null;
  return (100 * (monitored - down)) / monitored;
}

/** Rounds down, so any downtime at all never reads as a clean "100%". */
export function formatUptime(percent) {
  if (percent == null) return null;
  if (percent >= 100) return '100%';
  const floored = Math.floor(percent * 100) / 100;
  return `${floored.toFixed(2)}%`;
}

/** Incidents still open, or that ended inside the window; newest first. */
export function recentIncidents(history, now, count = HISTORY_DAYS) {
  const cutoff = now - count * DAY_MS;
  return (history?.incidents ?? [])
    .filter((incident) => Number.isFinite(Date.parse(incident.start)))
    .filter((incident) => !incident.end || Date.parse(incident.end) >= cutoff)
    .map((incident) => {
      const start = Date.parse(incident.start);
      const end = incident.end ? Date.parse(incident.end) : null;
      return { ...incident, startMs: start, endMs: end, seconds: ((end ?? now) - start) / 1000, ongoing: end == null };
    })
    .sort((a, b) => b.startMs - a.startMs);
}
