import { dailyProgress } from "../shared/goal.js";
import type { Period } from "../shared/meal.js";

const whole = (n: number) => Math.round(n).toLocaleString("en-US");
const exact = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

// Every figure in the daily summary comes from here, so the total, the
// difference and the bar can never disagree. A null total is an unlogged day,
// not a recorded zero.
export function daySummary(total: number | null, goal: number | null) {
  if (total === null || goal === null)
    return { logged: total === null ? null : whole(total), difference: null, over: false, percent: 0 };
  const { left_kcal, over_kcal } = dailyProgress(goal, total);
  const over = over_kcal > 0;
  const rounded = Math.round(total);
  // 2,099.6 of 2,100 must not read as reached, nor 2,100.4 as exactly on target.
  const close = over ? rounded <= goal : left_kcal > 0 && rounded >= goal;
  const percent = Math.round((total / goal) * 100);
  return {
    logged: close ? exact(total) : whole(total),
    // Subtract the rounded total, so the figures on screen add up.
    difference: close ? exact(over ? over_kcal : left_kcal) : whole(Math.abs(goal - rounded)),
    over,
    percent: over ? Math.max(101, percent) : left_kcal > 0 ? Math.min(99, percent) : 100,
  };
}

// Days without entries are unknown, not zero, so they stay out of the average.
export function weekSummary({ days, total_kcal }: Pick<Period, "days" | "total_kcal">) {
  const logged = days.filter((d) => d.total_kcal !== null).length;
  return { logged, average: total_kcal !== null && logged ? total_kcal / logged : null };
}
