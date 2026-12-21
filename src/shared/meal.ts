import type { z } from "zod";
import type { mealSchema } from "./validation.js";
export type Meal = z.infer<typeof mealSchema>;
export type Entry = Meal & { id: string; revision: number; total_kcal: number; day: string };
export type Day = { day: string; total_kcal: number | null; count: number };
export type Period = {
  version: string;
  timezone: string;
  total_kcal: number | null;
  days: Day[];
  meals: Entry[];
  has_more: boolean;
};

export function total(meal: Meal) {
  return meal.items.reduce((n, i) => n + Math.round(i.kcal * 1000), 0) / 1000;
}
export function estimate(value: number) {
  return "~" + Math.round(value).toLocaleString("en-US") + " kcal";
}
export function local(instant: string, zone: string) {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: zone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
    timeZoneName: "longOffset",
  }).formatToParts(new Date(instant));
  const part = (key: string) => parts.find((p) => p.type === key)!.value;
  return {
    date: [part("year").padStart(4, "0"), part("month"), part("day")].join("-"),
    time: part("hour") + ":" + part("minute"),
    offset: part("timeZoneName").slice(3) || "+00:00",
  };
}
export function timestamp(instant: string, zone: string) {
  const { date, time, offset } = local(instant, zone);
  return date + " · " + time + " " + zone + " (UTC" + offset + ")";
}
// Round-trip each neighboring offset. A gap has no match, a fold has two.
export function instants(date: string, time: string, zone: string) {
  const wall = date + "T" + time,
    ms = Date.parse(wall + "Z");
  if (!Number.isFinite(ms)) return [];
  const offsets = new Set(
    [-36, 0, 36].map((h) => local(new Date(ms + h * 3600000).toISOString(), zone).offset),
  );
  return [...offsets]
    .map((o) => wall + ":00" + o)
    .filter((value) => {
      const actual = local(value, zone);
      return date === actual.date && time === actual.time;
    });
}
