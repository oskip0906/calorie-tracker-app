import { local, type Period } from "../shared/meal.js";
import type { Client } from "./api.js";

export function today(zone: string) {
  return local(new Date().toISOString(), zone).date;
}

// Move the calendar date, independent of the length of either local day.
export function shift(day: string, days: number) {
  const date = new Date(day + "T12:00Z");
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

export function mealCount(period: Period) {
  return period.days.reduce((sum, day) => sum + day.count, 0);
}

export async function readPage(db: Client, ending: string, week: boolean, prior?: Period) {
  const last = prior?.meals.at(-1);
  const result = await db.rpc("history", {
    ending,
    week,
    cursor_id: last?.id ?? null,
    cursor_time: last?.occurred_at ?? null,
  });
  if (result.error) throw Error();
  const page = result.data;
  if (!prior) return page;
  if (page.version !== prior.version || page.timezone !== prior.timezone) return "changed";
  // Totals and counts cover the full selection, even on the first page.
  return { ...prior, meals: prior.meals.concat(page.meals), has_more: page.has_more };
}
