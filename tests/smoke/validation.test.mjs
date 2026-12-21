import assert from "node:assert/strict";
import test from "node:test";

test("meal validation never attempts dynamic code generation under CSP", async (t) => {
  // Observe the first schema import too. A caught Function probe still violates the browser policy.
  const compile = t.mock.method(globalThis, "Function");
  const { mealSchema } = await import("../../dist/shared/validation.js");
  mealSchema.parse({
    label: "Lunch",
    occurred_at: "2026-03-08T12:30:00-04:00",
    items: [{ food: "Soup", portion: "1 cup", kcal: 1234 }],
  });
  assert.equal(compile.mock.callCount(), 0);
});
