import type { Goal } from "../shared/goal.js";
import type { Period } from "../shared/meal.js";

export const pollInterval = 15_000;
const pageLifetime = 10_000;

type Snapshot<T> = { data: T; at: number };

function recent<T>(value: Snapshot<T> | undefined, lifetime: number) {
  if (!value) return;
  const age = Date.now() - value.at;
  if (age >= 0 && age < lifetime) return value;
}

// Different selections have unrelated versions. A newly opened week can
// reveal a change to a recent day (and vice versa), even before its next poll.
function conflicts(a: Period, b: Period) {
  if (a.timezone !== b.timezone) return true;
  return a.days.some((day) => {
    const other = b.days.find((d) => d.day === day.day);
    if (!other) return false;
    if (other.count !== day.count || other.total_kcal !== day.total_kcal) return true;
    const left = a.meals.filter((m) => m.day === day.day);
    const right = b.meals.filter((m) => m.day === day.day);
    return left.some((m, i) => right[i] && (m.id !== right[i].id || m.revision !== right[i].revision));
  });
}

// One instance per signed-in client. Keep only first pages (at most 6 x 20
// meals). Cursor reads still validate both the version and the time zone.
export function journalReads(canReuse: () => boolean, readGoal: () => Promise<Goal | null>) {
  const pages = new Map<string, Snapshot<Period>>();
  let goal: Snapshot<Goal> | undefined;
  let pending: Promise<Goal | null> | undefined;

  function clear() {
    pages.clear();
    goal = undefined;
    pending = undefined;
  }

  return {
    clear,
    clearPages: () => pages.clear(),
    page(day: string, week: boolean) {
      if (canReuse()) return recent(pages.get(day + week), pageLifetime);
    },
    remember(day: string, week: boolean, data: Period, at: number) {
      const key = day + week;
      // A changed period can also affect other cached days or weeks.
      const old = pages.get(key);
      if (old && old.data.version !== data.version) pages.clear();
      for (const [id, page] of pages) {
        if (!recent(page, pageLifetime) || conflicts(page.data, data)) pages.delete(id);
      }
      pages.delete(key);
      pages.set(key, { data, at });
      if (pages.size > 6) pages.delete(pages.keys().next().value!);
    },
    goal() {
      // Goal changes have their own version, independent of the meals.
      if (canReuse()) {
        const cached = recent(goal, 2 * pollInterval);
        if (cached) return Promise.resolve(cached.data);
        if (pending) return pending;
      }
      const at = Date.now();
      const request = readGoal().then((data) => {
        if (pending === request) {
          pending = undefined;
          goal = data ? { data, at } : undefined;
        }
        return data;
      });
      return (pending = request);
    },
    saved(data: Goal) {
      pending = undefined;
      goal = { data, at: Date.now() };
    },
  };
}
