import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { createGateway } from "../../scripts/gateway.mjs";
import { fixture } from "../helpers.mjs";
import { remote } from "../remote.mjs";

const meal = {
  label: "Example",
  occurred_at: "2026-11-01T01:30:00-04:00",
  items: [{ food: "Soup", portion: "1 cup", kcal: 1 }],
};

for (const status of [429, 504, 200]) {
  test(`a misleading receipt (HTTP ${status}) needs reconciliation and never triggers an automatic retry`, async (t) => {
    let saves = 0;
    const { origin, signIn } = await fixture(t, {
      gateway(config) {
        const app = createGateway(config);
        return async (req, res) => {
          if (!req.url.endsWith("/agent_save") || ++saves > 1) return app(req, res);
          const chunks = [];
          for await (const part of req) chunks.push(part);
          const { operation_id } = JSON.parse(Buffer.concat(chunks));
          res.writeHead(status, { "Content-Type": "application/json" });
          res.end(
            JSON.stringify({
              operation_id: status === 200 ? randomUUID() : operation_id,
              status: "saved",
              saved_at: new Date().toISOString(),
              meal_id: randomUUID(),
            }),
          );
        };
      },
    });
    const db = await signIn();
    await db("profile_set", { timezone: "America/Toronto" });
    const call = await remote(t, origin, db);
    const { draft_id, operation_id, preview } = await call("preview_meal", meal);
    assert.match(preview, /UTC-04:00/);
    const input = { draft_id, confirmed: true };
    const outcome = await call("save_meal", input, true);
    assert.equal(outcome.operation_id, operation_id);
    assert.match(
      outcome.message,
      status === 429 ? /429.*limit.*operation_status/ : /unknown.*operation_status/,
    );
    assert.doesNotMatch(JSON.stringify(outcome), /saved|meal_id/);
    assert.equal((await call("operation_status", { operation_id })).status, "unknown");
    assert.equal(saves, 1);
    const receipt = await call("save_meal", input);
    assert.equal(receipt.operation_id, operation_id);
    assert.equal(receipt.status, "saved");
    assert.equal((await call("operation_status", { operation_id })).meal_id, receipt.meal_id);
  });
}

test("only the explicitly confirmed preview is written, edits require another preview", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const call = await remote(t, origin, db);
  const first = await call("preview_meal", meal);
  const revised = { ...meal, items: [{ ...meal.items[0], kcal: 45.125 }] };
  await call("save_meal", { draft_id: first.draft_id, confirmed: true, meal: revised }, true);
  await call("save_meal", { draft_id: first.draft_id, confirmed: false }, true);
  const { draft_id } = await call("preview_meal", revised);
  await call("save_meal", { draft_id }, true);
  const range = { date: "2026-11-01" };
  assert.deepEqual((await call("get_day", range)).meals, []);
  await call("save_meal", { draft_id, confirmed: true });
  for (const name of ["get_day", "get_history"]) {
    const data = await call(name, range);
    assert.equal(data.meals.length, 1);
    assert.deepEqual(data.meals[0].items, revised.items);
    assert.equal(data.total_kcal, 45.125);
  }
});
