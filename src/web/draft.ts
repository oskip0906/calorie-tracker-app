import { instants, local, type Entry, type Meal } from "../shared/meal.js";
import { mealSchema } from "../shared/validation.js";

export const blankFood = { food: "", portion: "", kcal: "" };

export function makeDraft(entry: Entry | null, date: string, zone: string) {
  const when = local(entry?.occurred_at ?? new Date().toISOString(), zone);
  return {
    label: entry?.label ?? "",
    day: entry ? when.date : date,
    time: when.time,
    choice: "",
    items: entry?.items.map((i) => ({ ...i, kcal: String(i.kcal) })) ?? [blankFood],
    notes: entry?.notes ?? "",
  };
}

type Draft = ReturnType<typeof makeDraft>;
export function occurrences(draft: Draft, entry: Entry | null, zone: string) {
  const { day, time } = draft;
  if (!day || day.length !== 10 || !time) return [];
  if (entry) {
    const saved = local(entry.occurred_at, zone);
    // Even during a repeated hour a label-only edit keeps the exact original instant.
    if (day === saved.date && time === saved.time) return [entry.occurred_at];
  }
  return instants(day, time, zone);
}

export function prepare(draft: Draft, options: string[]): Meal | { field: string; error: string } {
  const { day, time, choice, label, notes, items } = draft;
  if (!label.trim()) return { field: "label", error: "Enter a meal name." };
  if (!day || day.length !== 10) return { field: "day", error: "Choose a date." };
  if (!time || !options.length)
    return { field: "time", error: "Choose a valid time. This local time does not exist." };
  if (options.length > 1 && !options.includes(choice))
    return { field: "offset", error: "This time occurs twice. Choose a UTC offset." };

  const result = mealSchema.safeParse({
    label,
    notes,
    occurred_at: options.length === 1 ? options[0] : choice,
    items: items.map(({ food, portion, kcal }) => ({
      food,
      portion,
      // Validate the text before conversion so blanks, exponents and excess precision cannot slip through.
      kcal: /^(?:\d+|\d*\.\d{1,3})$/.test(kcal.trim()) ? Number(kcal) : NaN,
    })),
  });
  if (result.success) return result.data;
  const { path } = result.error.issues[0]!;
  const field = path[0] === "items" ? String(path[2]) + String(path[1]) : String(path[0]);
  if (field.startsWith("kcal")) return { field, error: "Enter 0 to 100,000 kcal with up to three decimals." };
  if (field === "occurred_at") return { field: "time", error: "Choose a valid date and time." };
  return {
    field,
    error:
      field === "notes"
        ? "Use up to 2,000 plain text characters. Leave out links and images."
        : "Enter 1 to 200 plain text characters. Leave out links and images.",
  };
}
