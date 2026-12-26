/** The model only ever sees and sends the business's own wall-clock time; UTC stays internal. */

/** UTC instant -> "YYYY-MM-DDTHH:mm" in the given IANA zone. */
export function toLocalWallTime(iso: string, timeZone: string): string {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  })
    .format(new Date(iso))
    .replace(" ", "T");
}

/** Any "Z"/offset suffix is ignored on purpose: models tack one onto local times. */
export function fromLocalWallTime(value: string, timeZone: string): Date | null {
  const match = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2})/.exec(value);
  if (!match?.[1] || !match[2]) return null;
  const date = zonedWallTimeToUtc(match[1], match[2], timeZone);
  return Number.isNaN(date.getTime()) ? null : date;
}

/**
 * Converts a civil wall-clock time (e.g. "09:00 on 2026-08-15 in
 * America/New_York") to the UTC instant it represents, correctly handling
 * each IANA zone's offset — including DST — for that specific date. Uses
 * the standard two-pass `Intl.DateTimeFormat` technique so no date-library
 * dependency is needed.
 */
export function zonedWallTimeToUtc(dateStr: string, hourMinute: string, timeZone: string): Date {
  const initialGuess = new Date(`${dateStr}T${hourMinute}:00.000Z`);

  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });
  const parts = formatter.formatToParts(initialGuess);
  const part = (type: string): string => parts.find((p) => p.type === type)?.value ?? "00";

  const wallClockAsUtc = Date.UTC(
    Number(part("year")),
    Number(part("month")) - 1,
    Number(part("day")),
    Number(part("hour")),
    Number(part("minute")),
    Number(part("second")),
  );
  const offsetMs = wallClockAsUtc - initialGuess.getTime();
  return new Date(initialGuess.getTime() - offsetMs);
}
