import { instants, local, type Entry, type Meal } from "../shared/meal.js";
import { mealSchema } from "../shared/validation.js";

export const blankFood = { food: "", portion: "", kcal: "" };
export const defaultPortion = "1 serving";

export type FoodDraft = {
  label: string;
  day: string;
  time: string;
  choice: string;
  items: { food: string; portion: string; kcal: string }[];
  notes: string;
  grouped: boolean;
};

export function makeDraft(entry: Entry | null, date: string, zone: string): FoodDraft {
  const when = local(entry?.occurred_at ?? new Date().toISOString(), zone);
  return {
    label: entry?.label ?? "",
    day: entry ? when.date : date,
    time: when.time,
    choice: "",
    items: entry?.items.map((i) => ({ ...i, kcal: String(i.kcal) })) ?? [{ ...blankFood }],
    notes: entry?.notes ?? "",
    grouped: (entry?.items.length ?? 0) > 1,
  };
}

export function occurrences(draft: FoodDraft, entry: Entry | null, zone: string) {
  const { day, time } = draft;
  if (!day || day.length !== 10 || !time) return [];
  if (entry) {
    const saved = local(entry.occurred_at, zone);
    // Even during a repeated hour a non-time edit keeps the exact original instant.
    if (day === saved.date && time === saved.time) return [entry.occurred_at];
  }
  return instants(day, time, zone);
}

export function prepare(draft: FoodDraft, options: string[]): Meal | { field: string; error: string } {
  const { day, time, choice, notes, items, grouped } = draft;
  const firstFood = items[0]?.food.trim() ?? "";
  const isGrouped = grouped || items.length > 1;
  const label = isGrouped ? draft.label.trim() || firstFood : firstFood;

  if (isGrouped && !label) return { field: "label", error: "Enter a name." };
  if (!isGrouped && !firstFood) return { field: "food0", error: "Enter a food." };
  if (!day || day.length !== 10) return { field: "day", error: "Choose a date." };
  if (!time || !options.length)
    return { field: "time", error: "Choose a valid time. This local time does not exist." };
  if (options.length > 1 && !options.includes(choice))
    return { field: "offset", error: "This time occurs twice. Choose a UTC offset." };

  const normalizedItems = items.map(({ food, portion, kcal }) => ({
    food,
    portion: portion.trim() || defaultPortion,
    // Validate the text before conversion so blanks, exponents and excess precision cannot slip through.
    kcal: /^(?:\d+|\d*\.\d{1,3})$/.test(kcal.trim()) ? Number(kcal) : NaN,
  }));

  const result = mealSchema.safeParse({
    label,
    notes,
    occurred_at: options.length === 1 ? options[0] : choice,
    items: normalizedItems,
  });
  if (result.success) return result.data;
  const { path } = result.error.issues[0]!;
  const field = path[0] === "items" ? String(path[2]) + String(path[1]) : String(path[0]);
  if (field.startsWith("kcal")) {
    const raw = items[Number(path[1])]?.kcal.trim() ?? "";
    if (!raw) return { field, error: "Enter calories." };
    if (raw.startsWith("-")) return { field, error: "Calories can’t be negative." };
    return { field, error: "Enter 0 to 100,000 kcal (up to 3 decimals)." };
  }
  if (field.startsWith("food") && !items[Number(path[1])]?.food.trim())
    return { field, error: "Enter a food." };
  if (field === "occurred_at") return { field: "time", error: "Choose a valid date and time." };
  if (field === "label" && !isGrouped) {
    return { field: "food0", error: "Use 1 to 200 plain text characters without links or images." };
  }
  return {
    field,
    error:
      field === "notes"
        ? "Use up to 2,000 plain text characters without links or images."
        : "Use 1 to 200 plain text characters without links or images.",
  };
}
