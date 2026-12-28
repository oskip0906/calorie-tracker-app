import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { friendName, friends, progress } from "../../dist/shared/friends.js";
import { agent, browser, gatewayBrowser } from "../../dist/shared/operations.js";
import { friendAccess } from "../../dist/server/friendAccess.js";
import { createFriends } from "../../dist/server/friends.js";

const id = randomUUID();
const mutation = { id, operation_id: randomUUID() };
const week = Array.from({ length: 7 }, (_, i) => ({
  date: "2026-03-0" + (i + 1),
  kcal: i ? 0 : null,
  count: i ? 1 : 0,
}));
const report = {
  name: "alice",
  today: "2026-03-07",
  goal: 2000,
  logged: 0,
  days: week,
  meals: [{ date: "2026-03-07", kcal: 0, items: [{ food: "Tea", portion: "1 cup", kcal: 0 }] }],
};
const history = { id, ending: null, page: 0 };
const request = { operation_id: randomUUID(), from: "bob", name: "Alice" };
const write = { command: "INSERT", rowCount: 1, fields: ["applied"], rows: [{ applied: true }] };
const removed = { command: "DELETE", rowCount: 1, fields: [], rows: [] };
const untouched = { ...removed, rowCount: 0 };
const config = { SESSION_KEY: "fixture", GATEWAY_ORIGIN: "https://gateway.invalid", FRIENDS_MODE: "on" };
const call = (api, name, input) => api(name, input, "fixture", "a");
const rows = (data) => ({
  command: "SELECT",
  rowCount: data.length,
  fields: Object.keys(data[0] ?? {}),
  rows: data,
});
const locked = rows([{ admitted: 1 }]);

function adapter(t, respond, mode = "on") {
  const calls = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    assert.equal(url, config.GATEWAY_ORIGIN + "/v1/db/tx");
    assert.equal(init.headers.Authorization, "Bearer fixture");
    assert.ok(!("X-Agent-Token" in init.headers || "X-Server-Key" in init.headers));
    assert.equal(init.cache, "no-store");
    const tx = JSON.parse(init.body);
    calls.push(tx);
    return Response.json({ results: respond(tx) });
  });
  const api = createFriends({ ...config, FRIENDS_MODE: mode }, async (name) => {
    assert.equal(name, "profile_get");
    return { status: 200, body: { timezone: "UTC" } };
  });
  return { api, calls };
}

test("Friends is browser-only and rejects extra selectors, links and ambiguous names", () => {
  for (const name of Object.keys(friends)) {
    assert.ok(Object.hasOwn(browser, name));
    assert.ok(!Object.hasOwn(agent, name) && !Object.hasOwn(gatewayBrowser, name));
  }
  for (const name of [
    "",
    "  ",
    "ab",
    "x".repeat(25),
    "0bob",
    "@joe",
    "joe smith",
    "\u202eJoe",
    "a.example",
    "data:text",
    "аlice",
  ]) {
    assert.equal(friendName.safeParse(name).success, false);
  }
  assert.equal(friendName.parse("  Maya_123  "), "maya_123");
  for (const extra of [{ owner: "alice" }, { ending: "0001-01-06" }, { page: -1 }, { sql: "SELECT 1" }]) {
    assert.equal(friends.friend_history.input.safeParse({ ...history, ...extra }).success, false);
  }
  assert.equal(friends.friend_request.input.safeParse({ ...request, audience: "all" }).success, false);
  assert.equal(friends.friend_request.input.safeParse({ ...request, name: "al*" }).success, false);
  assert.equal(friends.friend_accept.input.safeParse({ ...mutation, sender: "jo" }).success, false);
});

test("off and missing profiles never spend a SQL account slot", async (t) => {
  let checked = 0;
  t.mock.method(globalThis, "fetch", () => assert.fail("unexpected SQL"));
  const profile = async () => {
    checked++;
    return { status: 200, body: { timezone: null } };
  };
  for (const mode of [undefined, "off"]) {
    const api = createFriends({ ...config, FRIENDS_MODE: mode }, profile);
    assert.equal((await call(api, "friends_list", {})).status, 404);
  }
  assert.equal(checked, 0);
  assert.equal((await call(createFriends(config, profile), "friends_list", {})).status, 409);
  assert.equal(checked, 1);
});

test("pilot requires the exact verified issuer and subject and a valid server roster", async () => {
  const issuer = "https://issuer.invalid";
  const digest = (sub) =>
    createHash("sha256")
      .update(JSON.stringify([issuer, sub]))
      .digest("hex");
  const a = digest("a"),
    b = digest("b");
  const pilot = { ...config, OIDC_ISSUER: issuer, FRIENDS_MODE: "pilot", FRIENDS_PILOT_HASHES: b + "," + a };
  const never = async () => assert.fail("unexpected profile read");
  for (const roster of [
    undefined,
    "",
    a,
    a + "," + a,
    a + "," + b + ",invalid",
    Array(101).fill(a).concat(b).join(","),
  ]) {
    const api = createFriends({ ...pilot, FRIENDS_PILOT_HASHES: roster }, never);
    assert.equal((await api("friends_list", {}, "fixture", "a")).status, 404);
  }
  assert.equal(friendAccess({ ...pilot, OIDC_ISSUER: issuer + "/other" }, "a"), undefined);
  assert.equal(friendAccess(pilot, "c"), undefined);
  assert.equal(friendAccess(pilot, "a").mode, "on");
  assert.deepEqual(friendAccess(pilot, "b").audience, [a, b].sort());
});

test("daily status distinguishes zero, missing data and exact fractional boundaries", () => {
  for (const [logged, goal, status] of [
    [null, null, "No logs today"],
    [null, 10, "No logs today"],
    [0, null, "No goal"],
    [0, 10, "On track"],
    [9.999, 10, "On track"],
    [10, 10, "Goal reached"],
    [10.001, 10, "Over goal"],
  ])
    assert.equal(progress({ logged, goal }), status);
});

test("history requires a locked pair and a strict, consecutive redacted week", async (t) => {
  let result = [locked, rows([report])];
  const { api, calls } = adapter(t, () => result);
  const read = () => call(api, "friend_history", history);
  assert.deepEqual(await read(), { status: 200, body: report });
  const [lock, query] = calls[0].statements;
  assert.match(lock.sql, /FOR SHARE/);
  assert.deepEqual(lock.params, [id, '"all"']);
  assert.deepEqual(query.params, [id, '"all"', null, 10, 0]);
  for (const bad of [
    { days: week.slice(1) },
    { days: [...week].reverse() },
    { days: [{ ...week[0], notes: "secret" }, ...week.slice(1)] },
    { today: "2026-03-08" },
    { meals: [{ ...report.meals[0], id }] },
    { meals: [{ ...report.meals[0], notes: "private" }] },
    { meals: [{ ...report.meals[0], items: [{ ...report.meals[0].items[0], owner: id }] }] },
    { zone: "UTC" },
  ]) {
    result = [locked, rows([{ ...report, ...bad }])];
    assert.deepEqual(await read(), { status: 502, body: { error: "unavailable" } });
  }
  result = [rows([]), rows([report])];
  assert.equal((await read()).status, 404);
});

test("revoke mode allows closing access only, including delete-only operations at capacity", async (t) => {
  const { api, calls } = adapter(
    t,
    ({ mode }) => (mode === "delete" ? [rows([{}]), removed, untouched] : [write]),
    "revoke",
  );
  for (const [name, input] of [
    ["history", history],
    ["request", request],
    ["accept", mutation],
    ["unblock", mutation],
    ["username", { operation_id: id, name: "maya", previous: null }],
  ])
    assert.equal((await call(api, "friend_" + name, input)).status, 404);
  assert.equal(calls.length, 0);
  for (const kind of ["remove", "decline", "withdraw"]) {
    assert.equal((await call(api, "friend_" + kind, mutation)).status, 200);
    const tx = calls.at(-1);
    assert.equal(tx.mode, "delete");
    assert.deepEqual(tx.statements[1].params, [id, '"all"', kind]);
  }
  assert.equal((await call(api, "friend_block", mutation)).status, 200);
});

test("removal needs the owner’s current membership and only succeeds on its deletion", async (t) => {
  const state = { username: "alice", membership: id, incoming: [], outgoing: [], friends: [], blocks: [] };
  const leave = { operation_id: randomUUID(), membership: id };
  const { api, calls } = adapter(
    t,
    ({ mode }) => {
      if (mode === "read") return [rows([state])];
      return [rows([{}]), untouched, calls.length === 2 ? removed : untouched];
    },
    "revoke",
  );
  assert.deepEqual((await call(api, "friends_list", {})).body, state);
  for (const input of [mutation, { ...leave, membership: null }, { ...leave, owner: "alice" }])
    assert.equal((await call(api, "friend_leave", input)).status, 400);
  assert.equal(calls.length, 1);
  assert.deepEqual(await call(api, "friend_leave", leave), { status: 200, body: { ok: true } });
  const { mode, statements } = calls[1];
  assert.equal(mode, "delete");
  assert.match(statements[0].sql, /pg_advisory_xact_lock/);
  assert.deepEqual(statements[1].params, [null, '"all"', "leave"]);
  assert.deepEqual(statements[2].params, [id, '"all"', "leave"]);
  assert.equal((await call(api, "friend_leave", leave)).status, 409);
  assert.equal(friends.friends_list.output.safeParse({ ...state, membership: null }).success, false);
  assert.equal(friends.friends_list.output.safeParse({ ...state, username: null }).success, false);
});

test("storage-limited block confirms disconnection separately", async (t) => {
  const api = createFriends(config, async () => ({ status: 200, body: { timezone: "UTC" } }));
  let count = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    if (++count === 1) return Response.json({}, { status: 429 });
    const tx = JSON.parse(init.body);
    assert.equal(tx.mode, "delete");
    assert.deepEqual(tx.statements[1].params, [id, '"all"', "block"]);
    return Response.json({ results: [rows([{}]), removed, untouched] });
  });
  assert.deepEqual(await call(api, "friend_block", mutation), { status: 409, body: { error: "removed" } });
  assert.equal(count, 2);
});

test("attempts use normalized parameters and per-account limits independent of removal", async (t) => {
  const { api, calls } = adapter(t, ({ mode }) =>
    mode === "delete" ? [rows([{}]), removed, untouched] : [write],
  );
  for (let i = 0; i < 30; i++) assert.equal((await call(api, "friend_request", request)).status, 200);
  const { sql, params } = calls[0].statements[0];
  assert.ok(!sql.includes("alice"));
  assert.deepEqual(JSON.parse(params[2]), { name: "alice", from: "bob", audience: "all" });
  assert.equal((await call(api, "friend_request", request)).status, 429);
  assert.equal((await api("friend_request", request, "fixture", "b")).status, 200);
  assert.equal((await call(api, "friend_remove", mutation)).status, 200);
});
