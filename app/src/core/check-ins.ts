/** When the character may ask about to-dos by themselves. The user sets all of it in the app. */
export interface CheckIns {
  on: boolean;
  /** Minutes before the same to-do is asked about again. It doubles each time, up to a day. */
  again: number;
  /** Hours until the first question about a to-do without a time. */
  first: number;
  /** The quiet hours, as "23:00". The same twice means there are none. */
  quietFrom: string;
  quietTo: string;
}

export const DEFAULTS: CheckIns = { on: true, again: 30, first: 3, quietFrom: "23:00", quietTo: "08:00" };

export const REPEATS = ["once", "daily", "weekdays", "weekly"] as const;
export type Repeat = (typeof REPEATS)[number];

export const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const CLOCK = /^([01]\d|2[0-3]):[0-5]\d$/;

/** Keep only what fits, so settings that were edited by hand can't break anything. */
export function readCheckIns(written: unknown): CheckIns {
  const given = (typeof written === "object" && written ? written : {}) as Record<string, unknown>;
  const number = (value: unknown, least: number, most: number, otherwise: number) =>
    typeof value === "number" && Number.isFinite(value) ? Math.min(Math.max(value, least), most) : otherwise;
  const clock = (value: unknown, otherwise: string) => (typeof value === "string" && CLOCK.test(value) ? value : otherwise);
  return {
    on: typeof given.on === "boolean" ? given.on : DEFAULTS.on,
    again: number(given.again, 5, 1440, DEFAULTS.again),
    first: number(given.first, 0.25, 168, DEFAULTS.first),
    quietFrom: clock(given.quietFrom, DEFAULTS.quietFrom),
    quietTo: clock(given.quietTo, DEFAULTS.quietTo),
  };
}

export function isQuiet(time: number, { quietFrom, quietTo }: CheckIns): boolean {
  const at = new Date(time).toTimeString().slice(0, 5);
  // Most quiet hours go past midnight.
  return quietFrom <= quietTo ? at >= quietFrom && at < quietTo : at >= quietFrom || at < quietTo;
}

/** How long to leave a to-do alone after asking about it this many times. */
export function patience(asked: number, { again }: CheckIns): number {
  return Math.min(again * MINUTE * 2 ** Math.max(asked - 1, 0), DAY);
}

/** The next time a repeating to-do is due, once it is done. Its hour stays the same when the clocks change. */
export function nextTime(due: number, repeat: Exclude<Repeat, "once">, now: number): number {
  const next = new Date(due);
  do next.setDate(next.getDate() + (repeat === "weekly" ? 7 : 1));
  while (next.getTime() <= now || (repeat === "weekdays" && [0, 6].includes(next.getDay())));
  return next.getTime();
}

/** Read a local time such as "2026-12-31T18:00". Null if it isn't one. */
export function readTime(text: string): number | null {
  const parts = /^(\d{4})-(\d\d)-(\d\d)T(\d\d):(\d\d)$/.exec(text)?.slice(1).map(Number);
  if (!parts) return null;
  const [year, month, day, hour, minute] = parts as [number, number, number, number, number];
  const date = new Date(year, month - 1, day, hour, minute);
  // February 31 would become a day in March.
  return date.getMonth() === month - 1 && date.getDate() === day && hour < 24 && minute < 60 ? date.getTime() : null;
}

/** The same form, for a time. */
export function writeTime(time: number): string {
  const date = new Date(time);
  const two = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`;
}
