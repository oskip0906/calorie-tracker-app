import test from "node:test";
import assert from "node:assert/strict";
import { mealSchema } from "../../dist/shared/validation.js";
import { estimate, instants, local, timestamp, total } from "../../dist/shared/meal.js";

const item = { food: " Soup ", portion: "1 cup", kcal: 0.125 };
const meal = { label: " Lunch ", occurred_at: "2026-03-08T12:30:00-04:00", items: [item] };
test("text-only meals use explicit estimates and unambiguous timestamps", () => {
  const valid = mealSchema.parse(meal);
  assert.equal(valid.label, "Lunch");
  assert.equal(valid.items[0].food, "Soup");
  for (const invalid of [
    { label: " " },
    { label: "Soup\0" },
    { label: "\ud800" },
    { notes: "ftp://example.invalid/a" },
    { label: "a".repeat(201) },
    { items: [] },
    { items: Array(51).fill(item) },
    { photo: "file" },
    { total_kcal: 0.125 },
    { notes: "https://example.invalid/meal.jpg" },
    { notes: "data:image/jpeg;base64,x" },
    { notes: "n".repeat(2001) },
    { occurred_at: "2026-03-08T08:30" },
    { occurred_at: "2026-02-30T08:30:00Z" },
    ...[
      { food: " " },
      { portion: "" },
      { unit: "kJ" },
      { image: "x" },
      ...[undefined, null, NaN, Infinity, -1, 1.0001, "100", 100001].map((kcal) => ({ kcal })),
    ].map((fields) => ({ items: [{ ...item, ...fields }] })),
  ])
    assert.equal(mealSchema.safeParse({ ...meal, ...invalid }).success, false);
  for (const kcal of [0, 99.999, 100000]) {
    assert.equal(
      mealSchema.parse({ ...meal, items: [{ ...item, portion: "2 cups", kcal }] }).items[0].kcal,
      kcal,
    );
  }
});
test("sum before rounding, halves up", () => {
  const sum = total({ ...meal, items: Array(4).fill(item) });
  assert.equal(sum, 0.5);
  assert.equal(estimate(item.kcal), "~0 kcal");
  assert.equal(estimate(sum), "~1 kcal");
  assert.equal(estimate(9420.5), "~9,421 kcal");
});
test("DST gap, two distinct offsets, fractional-hour zones and local midnight", () => {
  const zone = "America/Toronto";
  assert.deepEqual(instants("2026-03-08", "02:30", zone), []);
  assert.deepEqual(instants("2026-11-01", "01:30", zone), [
    "2026-11-01T01:30:00-04:00",
    "2026-11-01T01:30:00-05:00",
  ]);
  assert.equal(local("2026-03-08T04:59:59Z", zone).date, "2026-03-07");
  assert.equal(timestamp("2026-03-08T05:00Z", zone), "2026-03-08 · 00:00 America/Toronto (UTC-05:00)");
  assert.deepEqual(instants("2026-11-01", "01:30", "Asia/Kathmandu"), ["2026-11-01T01:30:00+05:45"]);
});
