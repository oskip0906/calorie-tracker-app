import { createHash } from "node:crypto";
import { z } from "zod";
import { dailyProgress, type Goal } from "../shared/goal.js";
import { local, total, type Period } from "../shared/meal.js";
import { instant } from "../shared/validation.js";

export const reportQuery = z.strictObject({
  period: z.enum(["day", "week", "calendar_week"]),
  date: z.iso.date().optional(),
  cursor: z
    .strictObject({
      date: z.iso.date(),
      version: z.string().regex(/^[a-f0-9]{64}$/),
      occurred_at: instant,
      id: z.uuid(),
      seen: z.int().positive(),
    })
    .optional(),
});

export class ReportError extends Error {}

export function reportRange(query: z.infer<typeof reportQuery>, timezone: string) {
  // Anchor continuations even if midnight passed since the first page.
  const { period, cursor } = query;
  const date = query.date ?? cursor?.date ?? local(new Date().toISOString(), timezone).date;
  if (cursor && date !== cursor.date) throw new ReportError("Date changed. Restart without the cursor.");
  const end = new Date(date + "T00:00Z");
  if (period === "calendar_week") end.setUTCDate(end.getUTCDate() + ((7 - end.getUTCDay()) % 7));
  // Work in calendar dates, independent of the length of a local day.
  const length = period === "day" ? 1 : 7;
  const dates = Array.from({ length }, (_, index) =>
    new Date(end.getTime() - (length - 1 - index) * 86400000).toISOString().split("T")[0]!,
  );
  if (dates.some((day) => day.length !== 10 || day.startsWith("0000")))
    throw new ReportError("Choose a report range within years 0001 to 9999.");
  return { period, date, dates, timezone, cursor };
}

// A single gateway page supplies the complete aggregates. Keep each meal intact
// even if one unusually large entry alone exceeds the detail budget.
const detailBudget = 24 * 1024;

// The gateway orders by instant and UUID descending. Date.parse alone loses
// the final three digits of a microsecond timestamp.
function instantKey(value: string) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  return new Date(value).toISOString().slice(0, -1) + fraction.padEnd(6, "0").slice(3);
}

export function reportPage(range: ReturnType<typeof reportRange>, data: Period, goal: Goal | undefined) {
  const { period, date, dates, timezone, cursor } = range;
  const version = createHash("sha256")
    .update(JSON.stringify([period, date, timezone, data.version, goal ?? "unavailable"]))
    .digest("hex");
  if (cursor && cursor.version !== version)
    throw new ReportError("Report changed. Discard prior pages and restart without the cursor.");
  if (data.timezone !== timezone || data.days.length !== dates.length) throw Error();

  let meal_count = 0;
  let days_logged = 0;
  let highest_day: { day: string; total_kcal: number } | null = null;
  let thousandths = 0;
  const days = [];
  for (const [index, { day, count, total_kcal }] of data.days.entries()) {
    if (day !== dates[index] || (count === 0) !== (total_kcal === null)) throw Error();
    if (total_kcal !== null) {
      meal_count += count;
      days_logged++;
      thousandths += Math.round(total_kcal * 1000);
      if (!highest_day || total_kcal > highest_day.total_kcal) highest_day = { day, total_kcal };
    }
    days.push({
      day,
      count,
      total_kcal,
      daily_goal: goal?.kcal && total_kcal !== null ? dailyProgress(goal.kcal, total_kcal) : null,
    });
  }
  if (data.total_kcal !== (days_logged ? thousandths / 1000 : null)) throw Error();
  const seen = cursor?.seen ?? 0;
  const fetched = seen + data.meals.length;
  if (
    fetched > meal_count ||
    data.has_more !== (fetched < meal_count) ||
    (!data.meals.length && (cursor || data.has_more))
  ) throw Error();

  const meals = [];
  let bytes = 0;
  let previous = cursor && instantKey(cursor.occurred_at) + cursor.id;
  for (const meal of data.meals) {
    const when = local(meal.occurred_at, timezone);
    const key = instantKey(meal.occurred_at) + meal.id;
    if (
      when.date !== meal.day ||
      !days.some((d) => d.day === meal.day && d.count) ||
      total(meal) !== meal.total_kcal ||
      (previous && key >= previous)
    ) throw Error();
    const detail = { ...meal, local_time: when.time, utc_offset: when.offset };
    bytes += Buffer.byteLength(JSON.stringify(detail));
    if (meals.length && bytes > detailBudget) break;
    meals.push(detail);
    previous = key;
  }
  const last = meals.at(-1);
  const has_more = seen + meals.length < meal_count;
  return {
    period,
    date,
    timezone,
    start_date: dates[0],
    end_date: dates.at(-1),
    version,
    total_kcal: data.total_kcal,
    meal_count,
    days_logged,
    average_logged_day_kcal: data.total_kcal === null ? null : data.total_kcal / days_logged,
    highest_day,
    daily_goal: goal ? goal.kcal === null ? null : { goal_kcal: goal.kcal } : { status: "unavailable" },
    days,
    meals,
    has_more,
    next_cursor: last && has_more
      ? { date, version, occurred_at: last.occurred_at, id: last.id, seen: seen + meals.length }
      : null,
    guidance:
      "Estimated kcal. Totals cover the entire range. Null totals mean no entries." +
      (has_more ? " Meal details are partial. Repeat the same request with next_cursor as cursor until null." : ""),
  };
}
