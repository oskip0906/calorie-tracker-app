import { instants, local, type Entry, type Meal } from "../shared/meal.js";
import { mealSchema } from "../shared/validation.js";

export const blankFood = { food: "", portion: "", kcal: "" };
export const defaultPortion = "1 serving";
export const decimal = /^(?:\d+|\d*\.\d{1,3})$/;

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

// The same foods, logged as a new entry now.
export function repeatDraft(entry: Meal, date: string, zone: string): FoodDraft {
  return {
    ...makeDraft(null, date, zone),
    label: entry.label,
    items: entry.items.map((item) => ({ ...item, kcal: String(item.kcal) })),
    notes: entry.notes ?? "",
    grouped: entry.items.length > 1,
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

// Collect every problem, so the form can explain each field while it is edited.
// The first one is the first offending field.
export function inspect(draft: FoodDraft, options: string[]) {
  const { day, time, choice, notes, items, grouped } = draft;
  const errors = new Map<string, string>();
  const add = (field: string, error: string) => {
    if (!errors.has(field)) errors.set(field, error);
  };
  const firstFood = items[0]?.food.trim() ?? "";
  const isGrouped = grouped || items.length > 1;
  const label = isGrouped ? draft.label.trim() || firstFood : firstFood;

  if (isGrouped && !label) add("label", "Enter a name.");
  if (!isGrouped && !firstFood) add("food0", "Enter a food.");
  const dated = !!day && day.length === 10;
  if (!dated) add("day", "Choose a date.");
  if (!time) add("time", "Enter a 24-hour time, like 19:41.");
  else if (dated && !options.length) add("time", "This local time does not exist on this date.");
  if (options.length > 1 && !options.includes(choice))
    add("offset", "This time occurs twice. Choose a UTC offset.");
  const placed = !errors.has("day") && !errors.has("time") && !errors.has("offset");

  const result = mealSchema.safeParse({
    label,
    notes,
    occurred_at: options.length === 1 ? options[0] : choice,
    items: items.map(({ food, portion, kcal }) => ({
      food,
      portion: portion.trim() || defaultPortion,
      // Validate the text before conversion so blanks, exponents and excess precision cannot slip through.
      kcal: decimal.test(kcal.trim()) ? Number(kcal) : NaN,
    })),
  });
  for (const { path } of result.success ? [] : result.error.issues) {
    const item = path[0] === "items" ? items[Number(path[1])] : undefined;
    const field = item ? String(path[2]) + String(path[1]) : String(path[0]);
    if (field === "occurred_at") {
      if (placed) add("time", "Choose a valid date and time.");
    } else if (field.startsWith("kcal")) {
      const raw = item!.kcal.trim();
      add(
        field,
        !raw
          ? "Enter calories."
          : raw.startsWith("-")
            ? "Calories can’t be negative."
            : "Enter 0 to 100,000 kcal (up to 3 decimals).",
      );
    } else if (field.startsWith("food") && !item!.food.trim()) add(field, "Enter a food.");
    else if (field === "notes")
      add(field, "Use up to 2,000 plain text characters without links or images.");
    else
      add(
        field === "label" && !isGrouped ? "food0" : field,
        "Use 1 to 200 plain text characters without links or images.",
      );
  }
  return { errors, meal: result.success && !errors.size ? result.data : null };
}

export function prepare(draft: FoodDraft, options: string[]): Meal | { field: string; error: string } {
  const { errors, meal } = inspect(draft, options);
  if (meal) return meal;
  const [field, error] = [...errors][0]!;
  return { field, error };
}

const text = (draft: FoodDraft, field: string) => {
  const item = /^(food|portion|kcal)(\d+)$/.exec(field);
  if (item) return draft.items[Number(item[2])]?.[item[1] as keyof typeof blankFood] ?? "";
  return field === "label" || field === "notes" || field === "time" || field === "day" ? draft[field] : "";
};

// A blank field, or a decimal still being typed, is unfinished rather than wrong.
export const unfinished = (draft: FoodDraft, field: string) => /^\s*(\d*\.)?$/.test(text(draft, field));

// Accept 7:41, 07:41 and 0741, like the 24-hour times in the journal.
export function parseTime(value: string) {
  const parts = /^([01]?\d|2[0-3]):?([0-5]\d)$/.exec(value.trim());
  return parts ? parts[1]!.padStart(2, "0") + ":" + parts[2] : "";
}
