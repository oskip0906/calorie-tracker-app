import { local } from "../shared/meal.js";

export const limitAdvice = "The app may be busy or you may have reached a usage limit. Try again later.";

const dateParts = { weekday: "short", month: "short", day: "numeric" } as const;
export const monthDay = { month: "short", day: "numeric" } as const;
export const shortDate: Intl.DateTimeFormatOptions = dateParts;
export const longDate = { weekday: "long", month: "long", day: "numeric" } as const;

export function pretty(day: string, options: Intl.DateTimeFormatOptions = { ...dateParts, year: "numeric" }) {
  return new Date(day + "T12:00Z").toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
}

export function stamp(instant: string, zone: string, precise = false) {
  const { date, time, offset } = local(instant, zone);
  const seconds = (instant.match(/T\d\d:\d\d(:\d\d(?:\.\d+)?)/)?.[1] ?? "").replace(/\.0+$/, "");
  const timePart = precise && seconds !== ":00" ? time + seconds : time;
  const zonePart = precise && zone !== "UTC" ? `${zone} (UTC${offset})` : zone;
  return `${pretty(date)} · ${timePart} ${zonePart}`;
}

export const kcal = (value: number) => Math.round(value).toLocaleString("en-US");
// A tiny recorded amount must not read as zero.
export const kcalOrLess = (value: number) => (value > 0 && value < 0.5 ? "<1" : kcal(value));
export const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
export const entryCount = (n: number) => count(n, "entry", "entries");

export function validZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone === "UTC" || zone.includes("/");
  } catch {
    return false;
  }
}

// The calendar works with Dates at the browser's local midnight. The journal
// works with plain calendar days in its own time zone.
export function toDate(day: string) {
  const [year, month, date] = day.split("-").map(Number);
  const result = new Date(2000, month - 1, date);
  result.setFullYear(year, month - 1, date);
  return result;
}

export function toDay(date: Date) {
  const pad = (n: number, length = 2) => String(n).padStart(length, "0");
  return [pad(date.getFullYear(), 4), pad(date.getMonth() + 1), pad(date.getDate())].join("-");
}
