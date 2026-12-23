import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMealServer } from "../../dist/mcp/main.js";
import { local } from "../../dist/shared/meal.js";
import { fixture } from "../helpers.mjs";
import { remote } from "../remote.mjs";

const meal = (occurred_at, kcal) => ({
  label: "Lunch",
  occurred_at,
  items: [{ food: "Soup", portion: "1 bowl", kcal }],
});

async function journal(t, timezone = "UTC") {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone });
  return { db, call: await remote(t, origin, db) };
}

test("read-only reports default to local today, reject bad queries and keep missing totals null", async (t) => {
  const zone = "Pacific/Kiritimati";
  const { db, call } = await journal(t, zone);
  const tool = (await call.client.listTools()).tools.find((tool) => tool.name === "get_report");
  assert.equal(tool.annotations.readOnlyHint, true);
  assert.equal(tool.annotations.idempotentHint, true);
  const today = () => local(new Date().toISOString(), zone).date;
  const before = today();
  const report = await call("get_report", { period: "day" });
  assert.ok([before, today()].includes(report.date));
  assert.equal(report.start_date, report.date);
  assert.equal(report.end_date, report.date);
  assert.equal(report.timezone, zone);
  assert.equal(report.days_logged, 0);
  assert.equal(report.total_kcal, null);
  assert.equal(report.highest_day, null);
  assert.equal(report.average_logged_day_kcal, null);
  assert.equal(report.daily_goal, null);
  assert.deepEqual(report.meals, []);
  assert.equal(report.next_cursor, null);
  for (const args of [
    {}, { period: "month" }, { period: "day", date: "2026-02-29" },
    { period: "week", cursor: {} }, { period: "day", owner: "other" },
    { period: "calendar_week", date: "9999-12-31" },
  ]) await call("get_report", args, true);
  await db("goal_set", { kcal: 1000, version: null });
  const settings = await call("get_report", { period: "week", date: "2199-01-04" });
  assert.equal(settings.meal_count, 0);
  assert.equal(settings.daily_goal.goal_kcal, 1000);
  assert.ok(!JSON.stringify(settings).includes("__tracker"));
});

test("weekly reports use local boundaries, preserve both clock offsets, zero and exact goal thresholds", async (t) => {
  const { db, call } = await journal(t, "America/Toronto");
  await db("goal_set", { kcal: 1000, version: null });
  const date = "2026-11-01";
  for (const [instant, kcal] of [
    ["2026-10-26T03:59:59Z", 2000],
    ["2026-10-26T04:00Z", 0],
    ["2026-10-27T12:00Z", 500],
    ["2026-10-28T12:00Z", 750],
    ["2026-10-29T12:00Z", 900],
    ["2026-10-30T12:00Z", 1000],
    ["2026-11-01T05:30Z", 500],
    ["2026-11-01T06:30Z", 500],
    ["2026-11-02T04:59:59Z", 0.001],
    ["2026-11-02T05:00Z", 3000],
  ]) await db("meal_create", { meal: meal(instant, kcal) });
  const week = await call("get_report", { period: "week", date });
  const calendar = await call("get_report", { period: "calendar_week", date: "2026-10-28" });
  assert.equal(week.start_date, "2026-10-26");
  assert.equal(week.end_date, date);
  assert.deepEqual(calendar.days, week.days);
  assert.deepEqual(week.days.map((d) => d.total_kcal), [0, 500, 750, 900, 1000, null, 1000.001]);
  assert.equal(week.days[0].daily_goal.left_kcal, 1000);
  assert.equal(week.days[5].daily_goal, null);
  assert.deepEqual(week.days.map((d) => d.daily_goal?.warning), [
    null, "50% of daily goal reached", "75% of daily goal reached", "90% of daily goal reached",
    "Daily goal reached", undefined, "Daily goal exceeded",
  ]);
  assert.equal(week.days[6].daily_goal.over_kcal, 0.001);
  assert.equal(week.meal_count, 8);
  assert.equal(week.days_logged, 6);
  assert.equal(week.total_kcal, 4150.001);
  assert.equal(week.average_logged_day_kcal, 4150.001 / 6);
  assert.deepEqual(week.highest_day, { day: date, total_kcal: 1000.001 });
  const day = await call("get_report", { period: "day", date });
  assert.deepEqual(day.days, [week.days[6]]);
  assert.deepEqual(day.meals.map((m) => [m.local_time, m.utc_offset]), [
    ["23:59", "-05:00"], ["01:30", "-05:00"], ["01:30", "-04:00"],
  ]);
  assert.deepEqual(day.meals[0].items, meal("", 0.001).items);
  assert.equal(day.meals[0].total_kcal, 0.001);
});

test("full summary on every page, stable cursor ties, stale versions, isolation and revocation", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  const other = await signIn("bob");
  for (const user of [db, other]) await user("profile_set", { timezone: "UTC" });
  const call = await remote(t, origin, db);
  const date = "2026-01-01";
  const args = { period: "week", date };
  const entry = meal(date + "T12:00:00.000001Z", 1.125);
  await other("meal_create", { meal: { ...entry, label: "Private" } });
  for (let i = 0; i < 41; i++) await db("meal_create", { meal: entry });
  const first = await call("get_report", args);
  assert.equal(first.start_date, "2025-12-26");
  assert.equal(first.meals.length, 20);
  assert.match(first.guidance, /partial/);
  const next = { period: "week", cursor: first.next_cursor };
  const second = await call("get_report", next);
  const third = await call("get_report", { ...args, cursor: second.next_cursor });
  assert.equal(third.next_cursor, null);
  const ids = new Set();
  for (const page of [first, second, third]) {
    assert.equal(page.version, first.version);
    assert.equal(page.total_kcal, 46.125);
    assert.equal(page.meal_count, 41);
    assert.equal(page.days.at(-1).count, 41);
    for (const row of page.meals) {
      assert.equal(row.label, "Lunch");
      ids.add(row.id);
    }
  }
  assert.equal(ids.size, 41);
  assert.match(await call("get_report", { ...next, date: "2025-12-31" }, true), /Restart/);
  assert.match(await call("get_report", { ...next, period: "day" }, true), /restart/);
  await db("goal_set", { kcal: 50, version: null });
  assert.match(await call("get_report", next, true), /restart/);
  const updated = await call("get_report", args);
  assert.equal(updated.days.at(-1).daily_goal.left_kcal, 3.875);
  await db("meal_create", { meal: entry });
  assert.match(await call("get_report", { ...args, cursor: updated.next_cursor }, true), /restart/);
  const [grant] = (await db("grants_list")).grants;
  await db("revoke_access", { id: grant.id });
  await assert.rejects(call("get_report", next), { code: 401 });
});

test("large details continue at the last returned meal without losing items", async (t) => {
  const { db, call } = await journal(t);
  const date = "2026-01-01";
  const args = { period: "day", date };
  const items = Array.from({ length: 50 }, () => ({ food: "梨".repeat(200), portion: "1", kcal: 1 }));
  for (let i = 0; i < 2; i++)
    await db("meal_create", { meal: { ...meal(date + "T00:00Z", 0), items } });
  const first = await call("get_report", args);
  assert.equal(first.total_kcal, 100);
  assert.equal(first.meals.length, 1);
  assert.equal(first.has_more, true);
  const last = await call("get_report", { ...args, cursor: first.next_cursor });
  assert.equal(last.has_more, false);
  assert.notEqual(first.meals[0].id, last.meals[0].id);
  for (const page of [first, last]) assert.deepEqual(page.meals[0].items, items);
});

test("day, report and confirmed save overlap independent reads once and fail safely", async (t) => {
  const date = "2026-03-08";
  const status = { status: "connected", timezone: "UTC", expires_at: null };
  let goalStatus = 200;
  let historyStatus = 200;
  let invalidPage;
  const reads = [];
  let pending = 0;
  let peak = 0;
  const server = createMealServer(async (name, args) => {
    if (name === "agent_save") return {
      status: 200,
      body: { operation_id: args.operation_id, status: "saved",
        meal_id: "f0d3b9c7-2d35-4e13-a7fa-a4ac5f0f2b39", saved_at: date + "T12:00Z" },
    };
    assert.equal(name, "agent_history");
    reads.push(args.ending);
    peak = Math.max(peak, ++pending);
    await Promise.resolve();
    pending--;
    const code = args.ending === date ? historyStatus : goalStatus;
    if (code !== 200) return { status: code, body: { error: "private detail" } };
    return { status: 200, body: {
      version: "v", timezone: "UTC", total_kcal: null, meals: [], has_more: false,
      days: [{ day: args.ending, count: 0, total_kcal: null }],
      ...(args.ending === date ? invalidPage : {}),
    } };
  }, "token", status);
  const client = new Client({ name: "local", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  async function invoke(name, args, error = false) {
    const result = await client.callTool({ name, arguments: args });
    assert.equal(!!result.isError, error);
    assert.doesNotMatch(result.content[0].text, /private detail/);
    return JSON.parse(result.content[0].text);
  }
  const args = { date, period: "day" };
  const { draft_id } = await invoke("preview_meal", meal(date + "T12:00Z", 0));
  for (const [name, input] of [
    ["get_day", { date }], ["get_report", args], ["save_meal", { draft_id, confirmed: true }],
  ]) {
    peak = 0;
    await invoke(name, input);
    assert.equal(peak, 2);
    assert.deepEqual(reads.splice(0).sort(), [date, "2199-01-04"]);
  }
  goalStatus = 503;
  assert.equal((await invoke("get_report", args)).daily_goal.status, "unavailable");
  goalStatus = 403;
  assert.match(await invoke("get_report", args, true), /access/);
  goalStatus = 200;
  historyStatus = 502;
  assert.match(await invoke("get_report", args, true), /Unavailable/);
  historyStatus = 200;
  for (invalidPage of [
    { timezone: "America/Toronto" },
    { total_kcal: 1, days: [{ day: date, count: 1, total_kcal: 2 }] },
    { has_more: true, total_kcal: 1, days: [{ day: date, count: 1, total_kcal: 1 }] },
    { days: [{ day: "2026-03-07", count: 0, total_kcal: null }] },
  ]) assert.match(await invoke("get_report", args, true), /Unavailable/);
});
