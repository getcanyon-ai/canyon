// One formatter for every elapsed time on every surface. Under an hour reads minutes, under a day
// hours, under sixty days days, beyond that months — always at least 1, so nothing reads 0m. The
// past is clamped: a timestamp in the future is not a negative age. Policy expiry needs the other
// read and gets its own when it lands.
type Unit = "m" | "h" | "d" | "mo";

function elapsed(at: string | null): [number, Unit] | null {
  if (at === null) return null;
  const ms = Date.now() - new Date(at).getTime();
  if (Number.isNaN(ms)) return null;
  const minutes = Math.max(1, Math.floor(ms / 60_000));
  if (minutes < 60) return [minutes, "m"];
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return [hours, "h"];
  const days = Math.floor(hours / 24);
  return days < 60 ? [days, "d"] : [Math.floor(days / 30), "mo"];
}

export function age(at: string | null): string {
  const span = elapsed(at);
  return span === null ? "—" : `${span[0]}${span[1]}`;
}

// The same span said out loud, for a column with room for the words: "29 days ago".
const WORDS: Record<Unit, [string, string]> = { m: ["minute", "minutes"], h: ["hour", "hours"], d: ["day", "days"], mo: ["month", "months"] };
export function ago(at: string | null): string {
  const span = elapsed(at);
  if (span === null) return "—";
  const [n, unit] = span;
  return `${n} ${WORDS[unit][n === 1 ? 0 : 1]} ago`;
}

// One way to say a moment (#404): `1 Dec, 10:24` in the reader's own time, 24-hour, and `1 Dec 2025, 10:24` when it isn't
// this year. Every moment on every surface is said with this; a list says how long ago, with this on hover.
// The same units the other way (#415), for an end still to come: "in 11 hours". One already past reads the least there is,
// as age clamps the future.
export function until(at: string | null): string {
  if (at === null) return "—";
  const ms = new Date(at).getTime() - Date.now();
  if (Number.isNaN(ms)) return "—";
  const [n, unit] = elapsed(new Date(Date.now() - ms).toISOString())!;
  return `in ${n} ${WORDS[unit][n === 1 ? 0 : 1]}`;
}

export function stamp(at: string): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return "—";
  const year = when.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" as const };
  return when.toLocaleString("en-GB", { day: "numeric", month: "short", ...year, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
}

// A day that isn't a moment, an approval's or a certificate's last day: `2 Oct`, `2 Oct 2027` when it isn't this year. In
// UTC, as stored, so a date never shifts a day for a reader east or west of it.
export function day(at: string): string {
  const when = new Date(at);
  if (Number.isNaN(when.getTime())) return "—";
  const year = when.getUTCFullYear() === new Date().getUTCFullYear() ? {} : { year: "numeric" as const };
  return when.toLocaleDateString("en-GB", { day: "numeric", month: "short", ...year, timeZone: "UTC" });
}

export function Age({ at, long = false }: { at: string | null; long?: boolean }) {
  return <span className="tnum text-sm text-text-faint" title={at === null ? undefined : stamp(at)}>{long ? ago(at) : age(at)}</span>;
}
