import { local, type Period } from "../shared/meal.js";
import type { Client } from "./api.js";
import { readPage, shift } from "./history.js";

// Spreadsheets run cells that start like a formula. Entry text can come from
// an agent, so keep it as text.
function cell(value: string | number) {
  const text = typeof value === "string" && /^[=+\-@\t\r]/.test(value) ? "'" + value : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function toCsv({ meals, timezone }: Pick<Period, "meals" | "timezone">) {
  const rows: (string | number)[][] = [["Date", "Time", "Time zone", "Entry", "Food", "Portion", "kcal", "Notes"]];
  for (const meal of [...meals].reverse()) {
    const { date, time } = local(meal.occurred_at, timezone);
    for (const { food, portion, kcal } of meal.items)
      rows.push([date, time, timezone, meal.label, food, portion, kcal, meal.notes ?? ""]);
  }
  return rows.map((row) => row.map(cell).join(",")).join("\r\n") + "\r\n";
}

export async function exportWeek(db: Client, ending: string) {
  let period: Period | undefined;
  do {
    const page = await readPage(db, ending, true, period);
    if (page === "changed") throw Error("Entries changed during the export.");
    period = page;
  } while (period.has_more);
  // The byte order mark makes Excel read the file as UTF-8.
  const url = URL.createObjectURL(new Blob(["\uFEFF" + toCsv(period)], { type: "text/csv" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `calories-${shift(ending, -6)}-to-${ending}.csv`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
