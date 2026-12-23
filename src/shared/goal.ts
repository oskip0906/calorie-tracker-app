export type Goal = { kcal: number | null; version: string | null };

export function dailyProgress(goal: number, total: number | null) {
  // Compare thousandths before display rounding, including a fractional overage.
  const used = Math.round((total ?? 0) * 1000);
  const target = goal * 1000;
  const warning =
    used > target
      ? "Daily goal exceeded"
      : used === target
        ? "Daily goal reached"
        : used >= goal * 900
          ? "90% of daily goal reached"
          : used >= goal * 750
            ? "75% of daily goal reached"
            : used >= goal * 500
              ? "50% of daily goal reached"
              : null;
  return {
    goal_kcal: goal,
    logged_kcal: used / 1000,
    left_kcal: Math.max(0, target - used) / 1000,
    over_kcal: Math.max(0, used - target) / 1000,
    warning,
  };
}
