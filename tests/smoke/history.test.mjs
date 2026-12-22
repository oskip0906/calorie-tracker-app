import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { fixture } from "../helpers.mjs";

const meal = {
  label: "Lunch",
  occurred_at: "2026-03-08T12:30:00-04:00",
  notes: "Synthetic",
  items: [
    { food: "Soup", portion: "1 bowl", kcal: 90.125 },
    { food: "Bread", portion: "1 slice", kcal: 30.375 },
  ],
};
const range = (ending, week = false) => ({ ending, week, cursor_time: null, cursor_id: null });

async function request(origin) {
  const token = randomBytes(32).toString("hex");
  const post = (op, input = {}) =>
    fetch(origin + "/api/agent/" + op, {
      method: "POST",
      headers: { "X-Agent-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  async function call(op, input) {
    const result = await post(op, input);
    assert.equal(result.status, 200, op);
    return result.json();
  }
  const { request_code: code } = await call("agent_request_access", { client_name: "Example" });
  return Object.assign(call, { code, post });
}

test("accounts retain separate histories, strict inputs and revision checks across sign-ins", async (t) => {
  const { signIn } = await fixture(t);
  const a = await signIn(),
    b = await signIn("bob");
  for (const user of [a, b]) await user("profile_set", { timezone: "America/Toronto" });
  const { id } = await a("meal_create", { meal });
  assert.equal((await (await signIn())("meal_get", { id })).total_kcal, 120.5);
  assert.equal((await b("history", range("2026-03-08"))).total_kcal, null);
  assert.equal((await b.post("meal_get", { id })).status, 404);
  assert.equal((await b.post("meal_update", { id, revision: 1, meal })).status, 404);
  assert.equal((await b.post("meal_delete", { id, revision: 1 })).status, 404);
  for (const bad of [
    { owner_id: randomUUID() },
    { owner: "alice" },
    { label: " " },
    { notes: "a\0b" },
    { photo: "image" },
    { total_kcal: 1 },
    { notes: "https://example.invalid" },
    { occurred_at: "2026-03-08T12:30" },
    { items: [] },
    { items: Array(51).fill(meal.items[0]) },
    { items: [{ ...meal.items[0], kcal: 3.1234 }] },
  ])
    assert.equal((await a.post("meal_create", { meal: { ...meal, ...bad } })).status, 400);
  const results = await Promise.all(
    ["A", "B"].map((label) => a.post("meal_update", { id, revision: 1, meal: { ...meal, label } })),
  );
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await a("meal_get", { id })).revision, 2);
  assert.equal((await a.post("meal_delete", { id, revision: 1 })).status, 409);
  await a("meal_delete", { id, revision: 2 });
  assert.equal((await a.post("meal_get", { id })).status, 404);
});

test("complete totals, equal-time cursors, moves, deletion and DST day boundaries", async (t) => {
  const { signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "America/Toronto" });
  const read = (ending, week = false, cursor = {}) => db("history", { ...range(ending, week), ...cursor });
  for (let i = 0; i < 45; i++) await db("meal_create", { meal });
  const ids = new Set();
  let cursor = {},
    page,
    version;
  do {
    page = await read("2026-03-08", true, cursor);
    version ??= page.version;
    assert.equal(page.version, version);
    assert.equal(page.total_kcal, 5422.5);
    assert.equal(page.days[0].total_kcal, null);
    for (const row of page.meals) ids.add(row.id);
    const last = page.meals.at(-1);
    cursor = { cursor_id: last.id, cursor_time: last.occurred_at };
  } while (page.has_more);
  assert.equal(ids.size, 45);
  const { id } = page.meals[0];
  await db("meal_update", {
    id,
    revision: 1,
    meal: { ...meal, occurred_at: "2026-03-08T04:59:59Z", items: [meal.items[0]] },
  });
  assert.equal((await read("2026-03-08")).total_kcal, 5302);
  assert.equal((await read("2026-03-07")).total_kcal, 90.125);
  const changed = await read("2026-03-08", true);
  assert.equal(changed.total_kcal, 5392.125);
  assert.notEqual(changed.version, version);
  await db("meal_delete", { id, revision: 2 });
  assert.equal((await read("2026-03-07")).total_kcal, null);
  assert.equal((await read("2026-03-08", true)).total_kcal, 5302);
  for (const [day, start, end, count] of [
    ["2026-03-08", "2026-03-08T05:00Z", "2026-03-09T04:00Z", 45],
    ["2026-11-01", "2026-11-01T04:00Z", "2026-11-02T05:00Z", 1],
  ]) {
    for (const occurred_at of [start, end]) await db("meal_create", { meal: { ...meal, occurred_at } });
    assert.equal((await read(day)).days[0].count, count);
  }
  const before = await read("2026-03-09");
  await db("profile_set", { timezone: "UTC" });
  const after = await read("2026-03-09");
  assert.equal(after.days[0].count, 1);
  assert.notEqual(before.version, after.version);
});

test("cancellation, single approval, owner-bound receipts, concurrent save and revocation", async (t) => {
  const { origin, signIn } = await fixture(t);
  const a = await signIn(),
    b = await signIn("bob");
  for (const user of [a, b]) await user("profile_set", { timezone: "UTC" });
  const canceled = await request(origin);
  await a("connection_request", { code: canceled.code, decision: "cancel" });
  assert.equal(
    (await b.post("connection_request", { code: canceled.code, decision: "approve" })).status,
    404,
  );
  assert.equal((await canceled.post("agent_status")).status, 401);
  const agent = await request(origin),
    other = await request(origin);
  const code = agent.code;
  await b("connection_request", { code, decision: "review" });
  await a("connection_request", { code, decision: "approve" });
  assert.equal((await b.post("connection_request", { code, decision: "approve" })).status, 404);
  assert.equal((await b.post("revoke_access", { code })).status, 404);
  assert.deepEqual((await b("grants_list")).grants, []);
  await b("connection_request", { code: other.code, decision: "approve" });
  const operation_id = randomUUID();
  const save = () => agent("agent_save", { operation_id, meal });
  const [one, two] = await Promise.all([save(), save()]);
  assert.deepEqual(one, two);
  assert.equal((await a("history", range("2026-03-08"))).meals.length, 1);
  assert.equal((await other("agent_operation_status", { operation_id })).status, "unknown");
  await a("meal_delete", { id: one.meal_id, revision: 1 });
  assert.deepEqual(await save(), one);
  assert.equal((await a("history", range("2026-03-08"))).meals.length, 0);
  const [attempt] = await Promise.all([
    agent.post("agent_save", { operation_id: randomUUID(), meal }),
    a("revoke_access", { code }),
  ]);
  assert.ok([200, 401].includes(attempt.status));
  assert.equal((await a("history", range("2026-03-08"))).meals.length, Number(attempt.ok));
  for (const [op, args] of [
    ["agent_status", {}],
    ["agent_operation_status", { operation_id }],
    ["agent_save", { operation_id, meal }],
    ["agent_history", range("2026-03-08")],
  ])
    assert.equal((await agent.post(op, args)).status, 401);
});

for (const [timezone, previous, repeated, weekEnd, early, late] of [
  // Havana repeats midnight in 2025. Newer time zone data keeps UTC-04 in November 2026.
  ["America/Havana", "2025-11-01", "2025-11-02", "2025-11-08", "-04:00", "-05:00"],
  ["America/Havana", "2026-10-31", "2026-11-01", "2026-11-07", "-04:00", "-05:00"],
  ["Atlantic/Azores", "2026-10-24", "2026-10-25", "2026-10-31", "+00:00", "-01:00"],
]) {
  test(`both UTC instants near midnight belong to ${repeated} in ${timezone}`, async (t) => {
    const { origin, signIn } = await fixture(t);
    const db = await signIn();
    await db("profile_set", { timezone });
    const agent = await request(origin);
    await db("connection_request", { code: agent.code, decision: "approve" });
    async function read(ending, week) {
      const browser = await db("history", range(ending, week));
      const remote = await agent("agent_history", range(ending, week));
      assert.deepEqual(remote, browser);
      return browser;
    }
    const entry = (occurred_at, kcal) => ({ ...meal, occurred_at, items: [{ ...meal.items[0], kcal }] });
    await db("meal_create", { meal: entry(`${previous}T23:59:59${early}`, 1) });
    await db("meal_create", { meal: entry(`${repeated}T00:30:00${late}`, 4) });
    const views = [
      [repeated, false, [4, 2], [6]],
      [previous, false, [1], [1]],
      [previous, true, [1], [null, null, null, null, null, null, 1]],
      [repeated, true, [4, 2, 1], [null, null, null, null, null, 1, 6]],
      [weekEnd, true, [4, 2], [6, null, null, null, null, null, null]],
    ];
    const before = await Promise.all(views.map(([ending, week]) => read(ending, week)));
    await db("meal_create", { meal: entry(`${repeated}T00:30:00${early}`, 2) });
    for (const [i, [ending, week, amounts, totals]] of views.entries()) {
      const view = await read(ending, week);
      assert.deepEqual(
        view.meals.map((m) => m.total_kcal),
        amounts,
      );
      assert.deepEqual(
        view.days.map((d) => d.total_kcal),
        totals,
      );
      assert.equal(
        view.total_kcal,
        amounts.reduce((a, b) => a + b),
      );
      assert.equal(view.version !== before[i].version, ending !== previous);
    }
  });
}

test("seven-day example preserves gaps and recomputes both days after a move", async (t) => {
  const { signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "America/Toronto" });
  const entries = [];
  for (const [day, values] of [
    [14, [510, 620, 780]],
    [15, [460, 620, 700]],
    [17, [520, 630, 710, 190]],
    [19, [490, 670, 680]],
    [20, [460, 620, 760]],
  ]) {
    values.forEach((kcal, i) =>
      entries.push({
        ...meal,
        occurred_at: `2026-12-${day}T${["08:15", "12:30", "18:45", "20:00"][i]}:00-05:00`,
        items: [{ food: "Example", portion: "1 serving", kcal }],
      }),
    );
  }
  for (const meal of entries) await db("meal_create", { meal });
  const week = () => db("history", range("2026-12-20", true));
  const initial = await week();
  assert.deepEqual(
    initial.days.map((d) => d.total_kcal),
    [1910, 1780, null, 2050, null, 1840, 1840],
  );
  assert.equal(initial.total_kcal, 9420);
  const lunch = initial.meals[1];
  const change = (values, revision) =>
    db("meal_update", {
      id: lunch.id,
      revision,
      meal: { ...meal, occurred_at: lunch.occurred_at, ...values },
    });
  await change({ items: [{ ...lunch.items[0], kcal: 455 }] }, 1);
  assert.equal((await week()).total_kcal, 9255);
  await change({ items: lunch.items, occurred_at: "2026-12-19T12:30:00-05:00" }, 2);
  const moved = await week();
  assert.deepEqual(
    moved.days.slice(-2).map((d) => d.total_kcal),
    [2460, 1220],
  );
  assert.equal(moved.total_kcal, 9420);
  await db("meal_delete", { id: lunch.id, revision: 3 });
  assert.equal((await week()).total_kcal, 8800);
});
