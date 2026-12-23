import test from "node:test";
import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { createGateway } from "../../scripts/gateway.mjs";

const meal = {
  label: " Soup ",
  occurred_at: "2026-03-08T05:00:00Z",
  items: [{ food: "Soup", portion: "bowl", kcal: 120.125 }],
};
async function setup(t, limits) {
  let clock = Date.parse("2026-03-01T00:00:00Z");
  const app = createGateway({
    clientId: "id",
    clientSecret: "secret",
    appKey: "key",
    limits,
    now: () => clock,
    verifyIdentity: async (token) => {
      if (token === "alternate") return { iss: "other", sub: "a" };
      if (!["a", "b"].includes(token)) throw Error();
      return { iss: "issuer", sub: token };
    },
  });
  const server = app.listen(0, "127.0.0.1");
  await new Promise((resolve) => server.once("listening", resolve));
  t.after(() => server.close());
  const url = `http://127.0.0.1:${server.address().port}/v1/calorie-tracker/`;
  async function call(op, body = {}, who = "a", agent = false, headers = {}) {
    const res = await fetch(url + op, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        "CF-Access-Client-Id": "id",
        "CF-Access-Client-Secret": "secret",
        "X-App-Key": "key",
        [agent ? "X-Agent-Token" : "Authorization"]: agent ? who : `Bearer ${who}`,
        ...headers,
      },
      body: JSON.stringify(body),
    });
    assert.equal(res.headers.get("cache-control"), "no-store");
    return [res.status, await res.json()];
  }
  const ok = async (...args) => {
    const [status, value] = await call(...args);
    assert.equal(status, 200, args[0]);
    return value;
  };
  return {
    call,
    ok,
    advance: (ms) => {
      clock += ms;
    },
  };
}

test("gateway rejects forged credentials and keys ownership by issuer and subject", async (t) => {
  const { call, ok } = await setup(t);
  for (const headers of [
    { "X-App-Key": "wrong" },
    { "CF-Access-Client-Id": "wrong" },
    { "CF-Access-Client-Secret": "wrong" },
    { Cookie: "unexpected" },
  ])
    assert.equal((await call("profile_get", {}, "a", false, headers))[0], 403);
  assert.equal((await call("profile_get", {}, "forged"))[0], 401);
  assert.equal((await call("agent_status", {}, "c".repeat(64), true))[0], 401);
  assert.equal((await call("profile_get", {}, "a", false, { "X-Agent-Token": "" }))[0], 401);
  assert.equal((await call("agent_status", {}, "c".repeat(64), true, { Authorization: "" }))[0], 401);
  assert.equal((await call("profile_get", {}, "a", false, { "content-type": "text/plain" }))[0], 400);
  await ok("profile_set", { timezone: "UTC" });
  assert.deepEqual(await ok("profile_get", {}, "alternate"), { timezone: null });
  assert.equal((await call("profile_set", { timezone: "UTC", owner: "other" }))[0], 400);
});

test("a full gateway blocks only new profiles and leaves existing journals usable", async (t) => {
  const { call, ok } = await setup(t, { accounts: 1 });
  const profile = { timezone: "UTC" };
  assert.deepEqual(await ok("profile_get", {}, "b"), { timezone: null });
  await ok("profile_set", profile);
  const { id } = await ok("meal_create", { meal });
  assert.deepEqual(await call("profile_set", profile, "b"), [409, { error: "full" }]);
  assert.deepEqual(await ok("profile_get", {}, "b"), { timezone: null });
  assert.deepEqual(await ok("profile_get"), profile);
  await ok("profile_set", { timezone: "America/Toronto" });
  assert.equal((await ok("profile_get")).timezone, "America/Toronto");
  assert.equal((await ok("meal_get", { id })).id, id);
});

test("browser and agent share a rolling create limit, with receipts checked first", async (t) => {
  const { call, ok, advance } = await setup(t, { daily: 2 });
  await ok("profile_set", { timezone: "UTC" });
  const token = "a".repeat(64);
  const { request_code: code } = await ok("agent_request_access", { client_name: "Test" }, token, true);
  await ok("connection_request", { code, decision: "approve" });
  const input = { meal, operation_id: randomUUID() };
  const receipt = await ok("agent_save", input, token, true);
  const row = await ok("meal_create", { meal });
  await ok("meal_update", { id: row.id, revision: 1, meal });
  await ok("meal_delete", { id: row.id, revision: 2 });
  const limited = [429, { error: "limited" }];
  assert.deepEqual(await ok("agent_save", input, token, true), receipt);
  const operation_id = randomUUID();
  assert.deepEqual(await call("agent_save", { meal, operation_id }, token, true), limited);
  assert.deepEqual(await ok("agent_operation_status", { operation_id }, token, true), {
    operation_id,
    status: "unknown",
  });
  advance(86400000 - 1);
  assert.deepEqual(await call("meal_create", { meal }), limited);
  advance(1);
  await ok("meal_create", { meal });
});

test("account and storage limits reject new meals without blocking edits or deletes", async (t) => {
  const limits = { meals: 1 };
  const { call, ok } = await setup(t, limits);
  for (const who of ["a", "b"]) await ok("profile_set", { timezone: "UTC" }, who);
  const { id } = await ok("meal_create", { meal });
  assert.deepEqual(await call("meal_create", { meal }), [429, { error: "limited" }]);
  await ok("meal_create", { meal }, "b");
  limits.storageFull = true;
  await ok("meal_update", { id, revision: 1, meal });
  await ok("meal_delete", { id, revision: 2 });
  assert.deepEqual(await call("meal_create", { meal }), [429, { error: "limited" }]);
  limits.storageFull = false;
  await ok("meal_create", { meal });
});

test("pairing throttle, five minute requests and 24 hour grants", async (t) => {
  const { call, ok, advance } = await setup(t);
  const pair = (n) =>
    call("agent_request_access", { client_name: "Example" }, n.toString(16).padStart(64, "0"), true);
  const [status, first] = await pair(0);
  assert.equal(status, 200);
  assert.deepEqual(await pair(0), [409, { error: "conflict" }]);
  const [, second] = await pair(1);
  for (let i = 2; i < 60; i++) assert.equal((await pair(i))[0], 200);
  assert.equal((await pair(60))[0], 429);
  await ok("profile_set", { timezone: "UTC" });
  advance(299999);
  await ok("connection_request", { code: first.request_code, decision: "approve" });
  advance(1);
  assert.deepEqual(
    await call("connection_request", { code: second.request_code, decision: "approve" }),
    [404, { error: "not_found" }],
  );
  assert.equal((await pair(60))[0], 200);
  // An unapproved reservation is no longer unique after expiry or cancellation.
  const [reused, next] = await pair(1);
  assert.equal(reused, 200);
  await ok("connection_request", { code: next.request_code, decision: "cancel" });
  assert.equal((await pair(1))[0], 200);
  const check = async () => (await call("agent_status", {}, "0".repeat(64), true))[0];
  advance(86400000 - 2);
  assert.equal(await check(), 200);
  advance(1);
  assert.equal(await check(), 401);
});

test("ongoing approvals bind the name to the grant and rotate a single digest across pruning", async (t) => {
  const { call, ok, advance } = await setup(t);
  await ok("profile_set", { timezone: "UTC" });
  const digest = (s) => createHash("sha256").update(s).digest("hex");
  const tag = (s) => digest(s).slice(0, 10);
  const [token, first, next, last] = ["a", "b", "c", "d"].map((s) => s.repeat(64));
  const name = "🥗".repeat(120);
  const client_name = `M2:${tag(token)}:${digest(first)}:${name}`;
  assert.equal([...client_name].length, 199);
  const { request_code: code } = await ok("agent_request_access", { client_name }, token, true);
  const review = await ok("connection_request", { code, decision: "review" });
  assert.equal(review.client_name, client_name);
  const approved = await ok("connection_request", { code, decision: "approve" });
  assert.equal(approved.client_name, name);
  assert.equal(approved.expires_at, "9999-12-31T23:59:59.000Z");
  const rotate = (current, replacement) => call(
    "agent_request_access",
    { client_name: `MR2:${tag(current)}:${digest(replacement)}` },
    current,
    true,
  );
  const [issued, pending] = await rotate(first, next);
  assert.equal(issued, 200);
  assert.equal((await ok("agent_status", {}, first, true)).status, "pending");
  assert.equal((await ok("grants_list")).grants.length, 1);
  advance(48 * 3600_000);
  assert.equal((await call("connection_request", { code: pending.request_code, decision: "review" }))[0], 404);
  assert.equal((await rotate(first, last))[0], 409);
  assert.equal((await rotate(next, last))[0], 200);
  assert.equal((await ok("agent_status", {}, token, true)).expires_at, approved.expires_at);
  await ok("revoke_access", { code });
  assert.equal((await rotate(last, first))[0], 409);
  assert.equal((await call("agent_status", {}, token, true))[0], 401);
  // A name tagged with a different token cannot create an ongoing grant.
  const other = await ok("agent_request_access", { client_name }, "e".repeat(64), true);
  const finite = await ok("connection_request", { code: other.request_code, decision: "approve" });
  assert.equal(Date.parse(finite.expires_at) - Date.parse(other.expires_at), 86400_000 - 300_000);
});

test("gateway ownership, history, pairing and durable receipts", async (t) => {
  const { call, ok } = await setup(t);
  assert.deepEqual(await ok("profile_get"), { timezone: null });
  assert.deepEqual(await call("meal_create", { meal }), [409, { error: "profile_required" }]);
  await ok("profile_set", { timezone: "America/Toronto" });
  await ok("profile_set", { timezone: "UTC" }, "b");
  assert.equal((await call("profile_set", { timezone: "Mars/Orbit" }))[0], 400);
  const row = await ok("meal_create", { meal });
  assert.equal(row.label, "Soup");
  assert.equal(row.day, "2026-03-08");
  const fractional = await ok("meal_create", {
    meal: { ...meal, occurred_at: "2026-03-07T23:00:00.123456-06:00" },
  });
  assert.equal(fractional.occurred_at, "2026-03-08T05:00:00.123456Z");
  await ok("meal_delete", { id: fractional.id, revision: 1 });
  assert.equal((await call("meal_get", { id: row.id }, "b"))[0], 404);
  assert.equal((await call("meal_create", { meal: { ...meal, photo: "x" } }))[0], 400);
  assert.equal((await call("meal_update", { id: row.id, revision: 2, meal }))[0], 409);
  assert.equal((await ok("meal_update", { id: row.id, revision: 1, meal })).revision, 2);
  for (let i = 0; i < 21; i++) await ok("meal_create", { meal });
  const params = { ending: "2026-03-08", week: true, cursor_time: null, cursor_id: null };
  const first = await ok("history", params);
  assert.equal(first.meals.length, 20);
  assert.equal(first.days.at(-1).count, 22);
  assert.equal(first.total_kcal, 2642.75);
  assert.equal(first.has_more, true);
  const last = first.meals.at(-1);
  const second = await ok("history", { ...params, cursor_time: last.occurred_at, cursor_id: last.id });
  assert.equal(second.meals.length, 2);
  assert.equal(first.version, second.version);
  const token = "a".repeat(64);
  const request = await ok("agent_request_access", { client_name: " Client " }, token, true);
  assert.equal((await ok("agent_status", {}, token, true)).status, "pending");
  assert.equal((await call("agent_history", params, token, true))[0], 401);
  await ok("connection_request", { code: request.request_code, decision: "review" });
  await ok("connection_request", { code: request.request_code, decision: "approve" });
  for (const code of [request.request_code, "FFFFFFFFFFFF"])
    assert.deepEqual(await call("connection_request", { code, decision: "review" }), [
      404,
      { error: "not_found" },
    ]);
  assert.equal((await ok("agent_status", {}, token, true)).timezone, "America/Toronto");
  assert.deepEqual(await ok("agent_history", params, token, true), first);
  assert.equal((await ok("grants_list")).grants.length, 1);
  const operation_id = randomUUID();
  assert.equal((await ok("agent_operation_status", { operation_id }, token, true)).status, "unknown");
  const saved = await ok("agent_save", { operation_id, meal }, token, true);
  assert.deepEqual(await ok("agent_save", { operation_id, meal }, token, true), saved);
  assert.equal(
    (await call("agent_save", { operation_id, meal: { ...meal, label: "changed" } }, token, true))[0],
    409,
  );
  await ok("meal_delete", { id: saved.meal_id, revision: 1 });
  assert.deepEqual(await ok("agent_operation_status", { operation_id }, token, true), saved);
  assert.deepEqual(await ok("agent_save", { operation_id, meal }, token, true), saved);
  assert.equal((await call("revoke_access", { code: request.request_code }, "b"))[0], 404);
  await ok("revoke_access", { code: request.request_code });
  assert.equal((await call("agent_status", {}, token, true))[0], 401);
});
