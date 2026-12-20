// Central time (America/Chicago) for the admin reports: days start at local
// midnight, weeks on Monday. MySQL's CONVERT_TZ needs time zone tables that
// many hosts don't load, so the conversion is built here instead: the UTC
// offsets in effect over the report's range, as a SQL CASE on the timestamp.

const ZONE = "America/Chicago";
const DAY_MS = 86_400_000;

const parts = new Intl.DateTimeFormat("en-US", {
  timeZone: ZONE,
  hourCycle: "h23",
  year: "numeric",
  month: "numeric",
  day: "numeric",
  hour: "numeric",
  minute: "numeric",
  second: "numeric",
});

/** Minutes to add to UTC to get Central time at `utcMs` (-360 or -300). */
export function offsetMinutes(utcMs: number): number {
  const p = Object.fromEntries(parts.formatToParts(utcMs).map((part) => [part.type, Number(part.value)]));
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((asUtc - Math.floor(utcMs / 1000) * 1000) / 60_000);
}

/** "YYYY-MM-DD" → the UTC instant of that day's midnight in Central time. */
export function midnightUtc(date: string): number {
  const [y, m, d] = date.split("-").map(Number);
  const wall = Date.UTC(y, m - 1, d);
  let utc = wall - offsetMinutes(wall) * 60_000;
  utc = wall - offsetMinutes(utc) * 60_000; // settle on the offset in effect at that midnight
  return utc;
}

/** The Central calendar date ("YYYY-MM-DD") at `utcMs`. */
export function centralDate(utcMs: number): string {
  return new Date(utcMs + offsetMinutes(utcMs) * 60_000).toISOString().slice(0, 10);
}

/** Adds days to a "YYYY-MM-DD" date. */
export const addDays = (date: string, days: number) => new Date(Date.parse(date) + days * DAY_MS).toISOString().slice(0, 10);

/** The Monday on or before `date`. */
export function mondayOf(date: string): string {
  const weekday = (new Date(date).getUTCDay() + 6) % 7; // Monday 0 … Sunday 6
  return addDays(date, -weekday);
}

export const monthOf = (date: string) => `${date.slice(0, 7)}-01`;

/** Instants in [fromMs, toMs) where Central's UTC offset changes, with the offset that starts there. */
function transitions(fromMs: number, toMs: number): { at: number; offset: number }[] {
  const found: { at: number; offset: number }[] = [];
  let previous = offsetMinutes(fromMs);
  for (let day = fromMs + DAY_MS; day < toMs + DAY_MS; day += DAY_MS) {
    const next = offsetMinutes(day);
    if (next === previous) continue;
    // Narrow the change down to the minute.
    let low = day - DAY_MS;
    let high = day;
    while (high - low > 60_000) {
      const mid = low + Math.floor((high - low) / 2);
      if (offsetMinutes(mid) === previous) low = mid;
      else high = mid;
    }
    // low < switch <= high, at most a minute apart, and clocks switch on the minute.
    found.push({ at: Math.floor(high / 60_000) * 60_000, offset: next });
    previous = next;
  }
  return found;
}

const sqlTime = (ms: number) => `'${new Date(ms).toISOString().slice(0, 19).replace("T", " ")}'`;

/**
 * A SQL expression turning the UTC TIMESTAMP `column` into a Central DATETIME,
 * correct for rows in [fromMs, toMs). The connection's time zone is UTC (db.ts).
 */
export function centralSql(column: string, fromMs: number, toMs: number): string {
  const changes = transitions(fromMs, toMs);
  if (changes.length === 0) return `(${column} + INTERVAL ${offsetMinutes(fromMs)} MINUTE)`;
  let offset = offsetMinutes(fromMs);
  const cases = changes.map((change) => {
    const clause = `WHEN ${column} < ${sqlTime(change.at)} THEN ${offset}`;
    offset = change.offset;
    return clause;
  });
  return `(${column} + INTERVAL (CASE ${cases.join(" ")} ELSE ${offset} END) MINUTE)`;
}
