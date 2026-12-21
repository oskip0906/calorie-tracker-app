import test from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
import { setTimeout as delay } from "node:timers/promises";
import { account, ok, denied, meal, agent, request, pair, sql } from "./helpers.mjs";

test("REST ownership, column privileges, validation and optimistic locking", async () => {
  const a = await account(),
    b = await account();
  const row = await ok(a.from("meals").insert(meal).select().single());
  assert.equal(row.total_kcal, 120.5);
  const other = () => b.from("meals");
  assert.equal((await ok(other().select().eq("id", row.id))).length, 0);
  await denied(other().insert({ ...meal, owner_id: row.owner_id }));
  assert.equal((await ok(other().update({ label: "Changed" }).eq("id", row.id).select())).length, 0);
  assert.equal((await ok(other().delete().eq("id", row.id).select())).length, 0);
  await denied(a.from("meals").update({ owner_id: randomUUID() }).eq("id", row.id));
  await denied(a.from("profiles").update({ timezone: "Mars/Orbit" }).eq("user_id", row.owner_id));
  assert.equal((await ok(b.from("profiles").select().eq("user_id", row.owner_id))).length, 0);
  const item = meal.items[0];
  for (const bad of [
    { items: [] },
    { items: Array(51).fill(item) },
    { label: "  " },
    { notes: "x".repeat(2001) },
    { label: "https://example.invalid/image.jpg" },
    { total_kcal: 999 },
    { items: [{ ...item, photo: "x" }] },
    ...[null, -1, 1.0012, 100001, "2"].map((kcal) => ({ items: [{ ...item, kcal }] })),
  ])
    await denied(a.from("meals").insert({ ...meal, ...bad }));
  await ok(a.from("meals").update({ label: "Changed" }).eq("id", row.id));
  for (const mutation of [a.from("meals").update(meal), a.from("meals").delete()])
    assert.equal((await ok(mutation.eq("id", row.id).eq("revision", 1).select())).length, 0);
  assert.equal((await ok(a.from("meals").select().single())).revision, 2);
});

test("whole-period aggregates, equal-time cursors, moves, edits, deletion and DST boundaries", async () => {
  const db = await account();
  const read = (ending, week = false, cursor = {}) => ok(db.rpc("history", { ending, week, ...cursor }));
  await ok(db.from("meals").insert(Array(45).fill(meal)));
  const ids = new Set();
  let cursor = {},
    page;
  do {
    page = await read("2026-03-08", true, cursor);
    assert.equal(page.total_kcal, 5422.5);
    assert.equal(page.days[0].total_kcal, null);
    for (const row of page.meals) ids.add(row.id);
    const last = page.meals.at(-1);
    cursor = { cursor_id: last.id, cursor_time: last.occurred_at };
  } while (page.has_more);
  assert.equal(ids.size, 45);
  const id = page.meals[0].id;
  await ok(
    db
      .from("meals")
      .update({ occurred_at: "2026-03-08T04:59:59Z", items: [meal.items[0]] })
      .eq("id", id),
  );
  assert.equal((await read("2026-03-08")).total_kcal, 5302);
  assert.equal((await read("2026-03-07")).total_kcal, 90.125);
  assert.equal((await read("2026-03-08", true)).total_kcal, 5392.125);
  await ok(db.from("meals").delete().eq("id", id));
  assert.equal((await read("2026-03-07")).total_kcal, null);
  assert.equal((await read("2026-03-08", true)).total_kcal, 5302);
  for (const [day, start, end, count] of [
    ["2026-03-08", "2026-03-08T05:00Z", "2026-03-09T04:00Z", 45],
    ["2026-11-01", "2026-11-01T04:00Z", "2026-11-02T05:00Z", 1],
  ]) {
    await ok(db.from("meals").insert([start, end].map((occurred_at) => ({ ...meal, occurred_at }))));
    assert.equal((await read(day)).days[0].count, count);
  }
  await ok(db.from("profiles").update({ timezone: "UTC" }).eq("timezone", "America/Toronto"));
  assert.equal((await read("2026-03-09")).days[0].count, 1);
});

for (const [timezone, previous, repeated, weekEnd, early, late] of [
  // Havana repeats midnight in 2025. Newer time zone data keeps UTC-04 in November 2026.
  ["America/Havana", "2025-11-01", "2025-11-02", "2025-11-08", "-04:00", "-05:00"],
  ["America/Havana", "2026-10-31", "2026-11-01", "2026-11-07", "-04:00", "-05:00"],
  ["Atlantic/Azores", "2026-10-24", "2026-10-25", "2026-10-31", "+00:00", "-01:00"],
]) {
  test(`both UTC instants near midnight belong to ${repeated} in ${timezone}`, async () => {
    const db = await account();
    await ok(db.from("profiles").update({ timezone }).eq("timezone", "America/Toronto"));
    const { token } = await pair(db);
    async function read(ending, week) {
      const browser = await ok(db.rpc("history", { ending, week }));
      const remote = await ok(agent.rpc("agent_history", { token, ending, week }));
      assert.deepEqual(remote, browser);
      return browser;
    }
    const entry = (occurred_at, kcal) => ({ ...meal, occurred_at, items: [{ ...meal.items[0], kcal }] });
    await ok(
      db.from("meals").insert([
        entry(`${previous}T23:59:59${early}`, 1),
        entry(`${repeated}T00:30:00${late}`, 4),
      ]),
    );
    const views = [
      [repeated, false, [2, 4], [6]],
      [previous, false, [1], [1]],
      [previous, true, [1], [null, null, null, null, null, null, 1]],
      [repeated, true, [4, 2, 1], [null, null, null, null, null, 1, 6]],
      [weekEnd, true, [4, 2], [6, null, null, null, null, null, null]],
    ];
    const before = await Promise.all(views.map(([ending, week]) => read(ending, week)));
    await ok(db.from("meals").insert(entry(`${repeated}T00:30:00${early}`, 2)));
    for (const [i, [ending, week, amounts, totals]] of views.entries()) {
      const view = await read(ending, week);
      assert.deepEqual(view.meals.map((m) => m.total_kcal), amounts);
      assert.deepEqual(view.days.map((d) => d.total_kcal), totals);
      assert.equal(view.total_kcal, amounts.reduce((a, b) => a + b));
      assert.equal(view.version !== before[i].version, ending !== previous);
    }
  });
}

test("pending, canceled, expired, forged and cross-account grants", async () => {
  const a = await account(),
    b = await account();
  const pending = await request();
  const status = (token) => agent.rpc("agent_status", { token });
  assert.equal((await ok(status(pending.token))).status, "pending");
  await denied(agent.rpc("agent_history", { token: pending.token, ending: "2026-03-08", week: true }));
  await denied(status("0".repeat(64)));
  await ok(a.rpc("connection_request", { code: pending.code, decision: "cancel" }));
  await denied(b.rpc("connection_request", { code: pending.code, decision: "approve" }));
  await denied(status(pending.token));
  const expired = await request(),
    grant = await pair(a);
  await denied(a.from("agent_grants").select("token_hash"));
  await denied(b.rpc("connection_request", { code: grant.code, decision: "approve" }));
  assert.equal(await ok(b.rpc("revoke_access", { code: grant.code })), false);
  assert.equal((await ok(b.from("agent_grants").select("request_code"))).length, 0);
  sql(
    `update public.agent_grants set expires_at=now() where request_code in ('${grant.code}','${expired.code}')`,
  );
  await denied(a.rpc("connection_request", { code: expired.code, decision: "approve" }));
  await denied(status(grant.token));
});

test("atomic receipts, conflicts, replay after deletion and isolation", async () => {
  const a = await account(),
    b = await account();
  const { token, code } = await pair(a),
    other = await pair(b),
    operation_id = randomUUID();
  const save = (payload) => agent.rpc("agent_save", { token, operation_id, meal: payload });
  for (const bad of [{ total_kcal: 1 }, { image: "x" }, { occurred_at: "2026-04-09T00:00" }, { items: [] }])
    await denied(save({ ...meal, ...bad }));
  const [one, two] = await Promise.all([ok(save(meal)), ok(save(meal))]);
  assert.deepEqual(one, two);
  assert.equal((await ok(a.from("meals").select())).length, 1);
  await denied(save({ ...meal, label: "Different" }));
  const lookup = (token) => agent.rpc("agent_operation_status", { token, operation_id });
  assert.equal((await ok(lookup(other.token))).status, "unknown");
  await denied(b.from("agent_operations").select());
  await ok(a.from("meals").delete().eq("id", one.meal_id));
  assert.deepEqual(await ok(save(meal)), one);
  assert.deepEqual(await ok(lookup(token)), one);
  assert.equal((await ok(a.from("meals").select())).length, 0);
  await ok(a.rpc("revoke_access", { code }));
  await denied(lookup(token));
  await denied(save(meal));
  await denied(agent.rpc("agent_history", { token, ending: "2026-03-08", week: false }));
});

test("revocation waits for an admitted save", { timeout: 20000 }, async () => {
  const db = await account(),
    { code, token } = await pair(db);
  const lock = spawn("docker", ["exec", "-i", "supabase_db_calorie-tracker", "psql", "-U", "postgres"], {
    stdio: ["pipe", "ignore", "ignore"],
  });
  async function until(condition) {
    for (let i = 0; i < 40; i++) {
      if (sql("select exists(select from pg_locks where relation='public." + condition + ")") === "t") return;
      await delay(50);
    }
    assert.fail("Expected lock was not observed");
  }
  let save, revoke;
  try {
    lock.stdin.write(
      "begin; set idle_in_transaction_session_timeout='12s'; lock public.meals in share mode;\n",
    );
    await until("meals'::regclass and mode='ShareLock' and granted");
    save = ok(agent.rpc("agent_save", { token, operation_id: randomUUID(), meal }));
    await until("meals'::regclass and not granted");
    let finished = false;
    revoke = ok(db.rpc("revoke_access", { code })).then((value) => {
      finished = true;
      return value;
    });
    await delay(300);
    assert.equal(finished, false);
  } finally {
    lock.stdin.end("rollback;\n");
  }
  assert.equal((await save).status, "saved");
  assert.equal(await revoke, true);
  await denied(agent.rpc("agent_save", { token, operation_id: randomUUID(), meal }));
});

test("seven-day example preserves gaps and recomputes both days after a move", async () => {
  const db = await account();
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
  await ok(db.from("meals").insert(entries));
  const week = () => ok(db.rpc("history", { ending: "2026-12-20", week: true }));
  const initial = await week();
  assert.deepEqual(
    initial.days.map((d) => d.total_kcal),
    [1910, 1780, null, 2050, null, 1840, 1840],
  );
  assert.equal(initial.total_kcal, 9420);
  const lunch = initial.meals[1];
  const change = (values, revision) =>
    ok(db.from("meals").update(values).eq("id", lunch.id).eq("revision", revision));
  await change({ items: [{ ...lunch.items[0], kcal: 455 }] }, 1);
  assert.equal((await week()).total_kcal, 9255);
  await change({ items: lunch.items, occurred_at: "2026-12-19T12:30:00-05:00" }, 2);
  const moved = await week();
  assert.deepEqual(
    moved.days.slice(-2).map((d) => d.total_kcal),
    [2460, 1220],
  );
  assert.equal(moved.total_kcal, 9420);
  await ok(db.from("meals").delete().eq("id", lunch.id).eq("revision", 3));
  assert.equal((await week()).total_kcal, 8800);
});
