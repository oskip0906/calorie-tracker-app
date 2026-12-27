import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import test from "node:test";
import { friendName, friends } from "../../dist/shared/friends.js";
import { agent, browser, gatewayBrowser } from "../../dist/shared/operations.js";
import { friendAccess } from "../../dist/server/friendAccess.js";
import { createFriends } from "../../dist/server/friends.js";

const id = randomUUID();
const mutation = { id, version: randomUUID(), operation_id: randomUUID() };
const week = Array.from({ length: 7 }, (_, i) => ({ date: "2026-03-0" + (i + 1), kcal: i ? 0 : null }));
const config = { SESSION_KEY: "fixture", GATEWAY_ORIGIN: "https://gateway.invalid", FRIENDS_MODE: "on" };
const call = (api, name, input) => api(name, input, "fixture", "session", "a");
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
  for (const name of ["", "  ", "x".repeat(33), "\u202eJoe", "Bob\n", "a.example", "data:text", "\u0301"]) {
    assert.equal(friendName.safeParse(name).success, false);
  }
  assert.equal(friendName.parse("  Maya  "), "Maya");
  for (const extra of [{ owner: "alice" }, { ending: "2026-03-01" }, { sql: "SELECT 1" }]) {
    assert.equal(friends.friend_history.input.safeParse({ id, ...extra }).success, false);
  }
  assert.equal(friends.friend_share.input.safeParse({ ...mutation, on: true }).success, false);
  assert.equal(
    friends.friend_share.input.safeParse({ ...mutation, on: false, proof: "0".repeat(64) }).success,
    false,
  );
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

test("history requires both locks and exactly seven consecutive strict rows", async (t) => {
  let result = [locked, locked, rows(week)];
  const { api, calls } = adapter(t, () => result);
  const read = () => call(api, "friend_history", { id });
  assert.deepEqual(await read(), { status: 200, body: { days: week } });
  assert.equal(calls[0].mode, "default");
  for (const statement of calls[0].statements.slice(0, 2)) {
    assert.match(statement.sql, /FOR SHARE/);
    assert.deepEqual(statement.params, [id, '"all"']);
    assert.ok(!statement.sql.includes(id));
  }
  for (const data of [
    week.slice(1),
    [...week].reverse(),
    [...week.slice(1), week[6]],
    [{ ...week[0], notes: "private" }, ...week.slice(1)],
    [{ ...week[0], kcal: 1.5 }, ...week.slice(1)],
  ]) {
    result = [locked, locked, rows(data)];
    assert.deepEqual(await read(), { status: 502, body: { error: "unavailable" } });
  }
  for (const missing of [0, 1, 2]) {
    result = [locked, locked, rows(week)];
    result[missing] = rows([]);
    assert.equal((await read()).status, 404);
  }
});

test("claim uses a digest, never puts the secret or a name into SQL, and emits an opaque receipt", async (t) => {
  const { api, calls } = adapter(t, () => [{ command: "INSERT", rowCount: 1, rows: [], fields: [] }]);
  const code = "X".repeat(32);
  const result = await call(api, "friend_request", { name: "Maya", code, operation_id: randomUUID() });
  assert.equal(result.status, 200);
  assert.deepEqual(Object.keys(result.body).sort(), ["id", "phrase"]);
  assert.ok(!JSON.stringify(calls).includes(code));
  const { sql, params } = calls[0].statements[0];
  assert.ok(!sql.includes("Maya"));
  assert.match(JSON.parse(params[2]).digest, /^[a-f0-9]{64}$/);
});

test("revoke mode denies new shares and history while retaining delete-only operations", async (t) => {
  const { api, calls } = adapter(
    t,
    () => [
      rows([{}]),
      rows([{ version: mutation.version }]),
      rows([{}]),
      { command: "DELETE", rowCount: 1, rows: [], fields: [] },
    ],
    "revoke",
  );
  for (const method of ["friend_history", "friend_preview"])
    assert.equal((await call(api, method, { id })).status, 404);
  assert.equal(
    (await call(api, "friend_share", { ...mutation, on: true, proof: "1".repeat(64) })).status,
    404,
  );
  assert.equal(calls.length, 0);
  assert.equal((await call(api, "friend_share", { ...mutation, on: false })).status, 200);
  assert.equal((await call(api, "friend_remove", mutation)).status, 200);
  for (const tx of calls) {
    assert.equal(tx.mode, "delete");
    for (const { sql } of tx.statements) assert.match(sql, /^(DELETE|SELECT) /);
    assert.deepEqual(tx.statements.at(-1).params, [id, mutation.version, '"all"']);
  }
});

test("a capped block reports partial removal explicitly and keeps the delete bound to the version", async (t) => {
  const api = createFriends(config, async () => ({ status: 200, body: { timezone: "UTC" } }));
  let count = 0;
  t.mock.method(globalThis, "fetch", async (_url, init) => {
    const tx = JSON.parse(init.body);
    if (++count === 1) return Response.json({ error: "rate_limited" }, { status: 429 });
    assert.equal(tx.mode, "delete");
    assert.match(tx.statements.at(-1).sql, /DELETE FROM api.friend_links/);
    assert.deepEqual(tx.statements.at(-1).params, [id, mutation.version, '"all"']);
    return Response.json({
      results: [
        rows([{}]),
        rows([{ version: mutation.version }]),
        rows([{}]),
        { command: "DELETE", rowCount: 1, rows: [], fields: [] },
      ],
    });
  });
  assert.deepEqual(await call(api, "friend_block", mutation), { status: 409, body: { error: "removed" } });
  assert.equal(count, 2);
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
    assert.equal((await api("friends_list", {}, "fixture", "session", "a")).status, 404);
  }
  assert.equal(friendAccess({ ...pilot, OIDC_ISSUER: issuer + "/other" }, "a"), undefined);
  assert.equal(friendAccess(pilot, "c"), undefined);
  assert.equal(friendAccess(pilot, "a").mode, "on");
  assert.deepEqual(friendAccess(pilot, "b").audience, [a, b].sort());
});

test("invitation bursts are isolated by account across sessions and never limit removal", async (t) => {
  const { api } = adapter(t, ({ mode }) =>
    mode === "delete"
      ? [
          rows([{}]),
          rows([{ version: mutation.version }]),
          rows([{}]),
          { command: "DELETE", rowCount: 1, rows: [], fields: [] },
        ]
      : [{ command: "INSERT", rowCount: 1, rows: [], fields: [] }],
  );
  const request = (user, session) =>
    api(
      "friend_request",
      { code: "X".repeat(32), name: "Maya", operation_id: randomUUID() },
      "fixture",
      session,
      user,
    );
  for (let i = 0; i < 30; i++) assert.equal((await request("a", String(i))).status, 200);
  assert.equal((await request("a", "another-session")).status, 429);
  assert.equal((await request("b", "other-user")).status, 200);
  assert.equal((await call(api, "friend_remove", mutation)).status, 200);
});
