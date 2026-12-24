import assert from "node:assert/strict";
import test from "node:test";
import { dailyProgress } from "../../dist/shared/goal.js";
import { isGoal, journalAdapter } from "../../dist/server/journal.js";
import { createGateway } from "../../scripts/gateway.mjs";
import { fixture } from "../helpers.mjs";
import { remote } from "../remote.mjs";

const unset = { kcal: null, version: null };
const marker = {
  label: "__tracker_daily_goal_v1__",
  occurred_at: "2199-01-02T00:00:00.000Z",
  notes: "2000",
  items: [{ food: "Daily goal", portion: "setting", kcal: 0 }],
};
const meal = (kcal, occurred_at = "2026-03-09T03:59:59Z") => ({
  label: "Lunch",
  occurred_at,
  items: [{ food: "Soup", portion: "1 bowl", kcal }],
});
const range = (ending, week = false) => ({ ending, week, cursor_time: null, cursor_id: null });

test("one warning at the highest exact threshold, before any rounding", () => {
  for (const [total, warning] of [
    [null, null],
    [0, null],
    [499.999, null],
    [500, "50%"],
    [749.999, "50%"],
    [750, "75%"],
    [899.999, "75%"],
    [900, "90%"],
    [999.999, "90%"],
    [1000, "Daily goal reached"],
    [1000.001, "Daily goal exceeded"],
  ]) {
    const result = dailyProgress(1000, total);
    assert.equal(result.warning?.split(" of")[0] ?? null, warning);
    assert.equal(result.left_kcal, Math.max(0, 1000000 - (total ?? 0) * 1000) / 1000);
    assert.equal(result.over_kcal, total > 1000 ? 0.001 : 0);
  }
  assert.equal(dailyProgress(1, 0.9).warning, "90% of daily goal reached");
});

test("only the exact setting is hidden, even from direct meal operations", async () => {
  const row = { ...marker, id: "ba06242c-785c-4d42-9ade-af6f03b9d90a", revision: 1, total_kcal: 0 };
  const gateway = journalAdapter(async (name, input) => {
    assert.equal(name, "meal_get");
    assert.deepEqual(input, { id: row.id });
    return { status: 200, body: row };
  });
  for (const [op, params] of [
    ["meal_get", {}],
    ["meal_update", { meal: meal(123), revision: 1 }],
    ["meal_delete", { revision: 1 }],
  ]) {
    const reply = await gateway(op, { id: row.id, ...params }, { idToken: "alice" });
    assert.deepEqual(reply, { status: 404, body: { error: "not_found" } });
  }
  assert.ok(isGoal({ ...row, occurred_at: "2199-01-02T00:00:00+00:00" }));
  for (const change of [
    { notes: "0" },
    { notes: "01" },
    { notes: "1.5" },
    { notes: "1000000000" },
    { occurred_at: "2199-01-02T00:00:00.000001Z" },
    { label: "Dinner" },
    { items: meal(0).items },
    { items: [...row.items, ...row.items] },
    { total_kcal: 1 },
  ])
    assert.equal(isGoal({ ...row, ...change }), false);
});

test("one setting per account survives login, edits and clear with stale-write protection", async (t) => {
  const { signIn, origin } = await fixture(t);
  const a = await signIn(),
    b = await signIn("bob");
  for (const db of [a, b]) await db("profile_set", { timezone: "UTC" });
  assert.deepEqual(await a("goal_get"), unset);
  for (const kcal of [0, -1, 1.5, "123", 1000000000]) {
    assert.equal((await a.post("goal_set", { kcal, version: null })).status, 400);
  }
  assert.equal((await a.post("goal_get", { owner: "bob" })).status, 400);
  const requests = await Promise.all([123, 456].map((kcal) => a.post("goal_set", { kcal, version: null })));
  assert.deepEqual(requests.map((r) => r.status).sort(), [200, 409]);
  const first = await requests.find((r) => r.ok).json();
  assert.deepEqual(await (await signIn())("goal_get"), first);
  assert.deepEqual(await b("goal_get"), unset);
  assert.equal((await b.post("goal_set", first)).status, 409);
  const second = await a("goal_set", { ...first, kcal: 600 });
  assert.notEqual(second.version, first.version);
  assert.equal((await a.post("goal_set", { ...first, kcal: null })).status, 409);
  const agent = await remote(t, origin, b);
  assert.equal((await agent("get_day", { date: "2026-03-08" })).daily_goal, undefined);
  assert.equal((await a.post("meal_create", { meal: marker })).status, 400);
  const { id, revision } = await a("meal_create", { meal: meal(90) });
  assert.equal((await a.post("meal_update", { id, revision, meal: marker })).status, 400);
  await agent("preview_meal", { ...marker, label: " " + marker.label }, true);
  assert.deepEqual(await a("goal_set", { ...second, kcal: null }), unset);
  assert.deepEqual(await a("goal_get"), unset);
  await a("goal_set", { kcal: first.kcal, version: null });
  assert.equal((await a.post("goal_set", { ...first, kcal: null })).status, 409);
});

test("real meals survive the settings date, including a hidden last page and zone changes", async (t) => {
  const { signIn, origin } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "Pacific/Kiritimati" });
  const goal = await db("goal_set", { kcal: 2000, version: null });
  const agent = await remote(t, origin, db);
  const date = "2199-01-02";
  const empty = await db("history", range(date, true));
  assert.deepEqual(empty.meals, []);
  assert.equal(empty.total_kcal, null);
  assert.ok(empty.days.every((d) => d.count === 0 && d.total_kcal === null));
  for (let i = 0; i < 20; i++) await db("meal_create", { meal: meal(10, "2199-01-02T01:00Z") });
  assert.deepEqual(await db("goal_get"), goal);
  for (const result of [await db("history", range(date)), await agent("get_history", { date })]) {
    assert.equal(result.has_more, false);
    assert.equal(result.meals.length, 20);
    assert.equal(result.days.at(-1).count, 20);
    assert.equal(result.total_kcal, 200);
    assert.ok(!JSON.stringify(result).includes(marker.label));
    assert.equal(result.daily_goal, undefined);
  }
  await db("meal_create", { meal: meal(11, marker.occurred_at) });
  const first = await agent("get_day", { date });
  const last = await agent("get_day", { date, cursor: first.next_cursor });
  assert.equal(last.meals.length, 1);
  assert.equal(last.meals[0].label, "Lunch");
  assert.equal(last.days[0].count, 21);
  assert.equal(last.daily_goal.logged_kcal, 211);
  await db("profile_set", { timezone: "America/Los_Angeles" });
  assert.deepEqual(await db("goal_get"), goal);
  assert.equal((await db("history", range("2199-01-01"))).days[0].count, 21);
});

test("MCP saves use the complete local day across DST, updates and deletes, with no weekly warning", async (t) => {
  const { signIn, origin } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "America/Toronto" });
  await db("goal_set", { kcal: 1000, version: null });
  const agent = await remote(t, origin, db);
  const date = "2026-03-08";
  await db("meal_create", { meal: meal(999, "2026-03-09T04:00Z") });
  for (let i = 0; i < 20; i++) await db("meal_create", { meal: meal(45, "2026-03-08T05:00Z") });
  const { draft_id } = await agent("preview_meal", meal(100.001));
  const saved = await agent("save_meal", { draft_id, confirmed: true });
  assert.equal(saved.message, "Saved ~100 kcal. 2026-03-08 · 0.001 kcal over. Daily goal exceeded.");
  assert.deepEqual(saved.daily_goal, {
    date,
    timezone: "America/Toronto",
    goal_kcal: 1000,
    logged_kcal: 1000.001,
    left_kcal: 0,
    over_kcal: 0.001,
    warning: "Daily goal exceeded",
  });
  assert.deepEqual((await agent("get_day", { date })).daily_goal, saved.daily_goal);
  assert.equal((await agent("get_history", { date })).daily_goal, undefined);
  const id = saved.meal_id;
  await db("meal_update", { id, revision: 1, meal: meal(100) });
  assert.equal((await agent("get_day", { date })).daily_goal.warning, "Daily goal reached");
  await db("meal_delete", { id, revision: 2 });
  assert.equal((await agent("get_day", { date })).daily_goal.warning, "90% of daily goal reached");
});

test("limits apply to settings and failed progress reads preserve a confirmed receipt", async (t) => {
  let failHistory = false;
  const { signIn, origin } = await fixture(t, {
    gateway(config) {
      const app = createGateway({ ...config, limits: { daily: 2 } });
      return (req, res) => {
        if (failHistory && req.url.endsWith("/agent_history")) {
          res.writeHead(503);
          return res.end();
        }
        return app(req, res);
      };
    },
  });
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const agent = await remote(t, origin, db);
  const { draft_id, operation_id } = await agent("preview_meal", meal(100));
  const goal = await db("goal_set", { kcal: 100, version: null });
  failHistory = true;
  const result = await agent("save_meal", { draft_id, confirmed: true });
  assert.equal(result.status, "saved");
  assert.equal(result.daily_goal.status, "unavailable");
  assert.equal((await agent("operation_status", { operation_id })).meal_id, result.meal_id);
  await db("goal_set", { ...goal, kcal: null });
  assert.equal((await db.post("goal_set", { kcal: 123, version: null })).status, 429);
  assert.deepEqual(await db("goal_get"), unset);
});
