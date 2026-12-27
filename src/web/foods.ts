import type { Entry, Meal } from "../shared/meal.js";
import type { Client } from "./api.js";
import { readPage, shift } from "./history.js";

export type Food = Meal["items"][number];

const key = (name: string) => name.trim().toLowerCase();

export const entryName = (entry: Meal) => (entry.items.length === 1 ? entry.items[0].food : entry.label);

function newestBy<T>(rows: T[], name: (row: T) => string) {
  const seen = new Map<string, T>();
  for (const row of rows) if (!seen.has(key(name(row)))) seen.set(key(name(row)), row);
  return [...seen.values()];
}

// The latest version of each entry, newest first. Entries repeat between the
// open day and the recent weeks, so keep one of each.
export function recentEntries(entries: Entry[]) {
  const sorted = [...entries].sort((a, b) => Date.parse(b.occurred_at) - Date.parse(a.occurred_at));
  return newestBy(sorted, entryName);
}

export function recentFoods(entries: Entry[]): Food[] {
  return newestBy(
    recentEntries(entries).flatMap((entry) => entry.items),
    (item) => item.food,
  );
}

// The first page of each of the last two weeks, at most 40 entries.
export async function readRecent(db: Client, ending: string): Promise<Entry[]> {
  const pages = await Promise.all([ending, shift(ending, -7)].map((day) => readPage(db, day, true)));
  return pages.flatMap((page) => (page === "changed" ? [] : page.meals));
}
