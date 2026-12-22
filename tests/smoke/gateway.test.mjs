import test from "node:test";
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import express from "express";
import { fixture } from "../helpers.mjs";

test("gateway receives fixed paths, server credentials and only the selected identity", async (t) => {
  const calls = [];
  const { origin, signIn } = await fixture(t, {
    gateway({ clientId, clientSecret, appKey, verifyIdentity }) {
      const app = express();
      app.use(express.json());
      app.post("/v1/calorie-tracker/:operation", async (req, res) => {
        const agent = req.get("X-Agent-Token");
        const bearer = req.get("Authorization");
        const identity = bearer ? await verifyIdentity(bearer.replace(/^Bearer /, "")) : undefined;
        calls.push({
          operation: req.params.operation,
          valid:
            req.get("Content-Type") === "application/json" &&
            (agent ? bearer === undefined : agent === undefined) &&
            req.get("CF-Access-Client-Id") === clientId &&
            req.get("CF-Access-Client-Secret") === clientSecret &&
            req.get("X-App-Key") === appKey,
          browser: identity?.sub,
          agent: !!agent,
          cookie: !!req.headers.cookie,
          csrf: !!req.get("X-CSRF-Token"),
          input: req.body,
        });
        res.json(agent ? { status: "pending", expires_at: "2026-12-30T03:00Z" } : { timezone: null });
      });
      return app;
    },
  });
  const a = await signIn();
  await a("profile_get");
  const send = (token, input = {}) =>
    fetch(origin + "/api/agent/agent_status", {
      method: "POST",
      headers: { "X-Agent-Token": token, "Content-Type": "application/json" },
      body: JSON.stringify(input),
    });
  const token = randomBytes(32).toString("hex");
  assert.equal((await send(token)).status, 200);
  assert.equal((await send("A".repeat(64))).status, 401);
  assert.equal((await send("0".repeat(63))).status, 401);
  assert.equal((await send(token, { token })).status, 400);
  assert.equal(
    (
      await a.post("history", {
        ending: "2026-01-01",
        week: false,
        cursor_id: null,
        cursor_time: "2026-01-01T00:00Z",
      })
    ).status,
    400,
  );
  assert.equal((await a.post("meal_create", { owner_id: "other" })).status, 400);
  assert.equal((await a.post("agent_status")).status, 404);
  assert.deepEqual(calls, [
    {
      operation: "profile_get",
      valid: true,
      browser: "alice",
      agent: false,
      cookie: false,
      csrf: false,
      input: {},
    },
    {
      operation: "agent_status",
      valid: true,
      browser: undefined,
      agent: true,
      cookie: false,
      csrf: false,
      input: {},
    },
  ]);
});

test("only an exact profile_set full conflict is forwarded", async (t) => {
  let reply;
  const { signIn } = await fixture(t, {
    gateway() {
      const app = express();
      app.post("/v1/calorie-tracker/:operation", (_req, res) => reply(res));
      return app;
    },
  });
  const a = await signIn();
  const set = () => a.post("profile_set", { timezone: "UTC" });

  reply = (res) => res.status(409).json({ error: "full" });
  let result = await set();
  assert.equal(result.status, 409);
  assert.deepEqual(await result.json(), { error: "full" });

  for (const send of [
    (res) => res.status(409).json({ error: "full", extra: true }),
    (res) => res.status(409).type("json").send('{"error":"full"'),
    (res) => res.status(409).type("json").send('{"error":"full"}'.padEnd(257)),
    (res) => res.status(409).type("text").send('{"error":"full"}'),
    (res) => res.status(409).json({ error: "other" }),
  ]) {
    reply = send;
    result = await set();
    assert.equal(result.status, 409);
    assert.deepEqual(await result.json(), { error: "conflict" });
  }

  reply = (res) => res.status(409).json({ error: "full" });
  result = await a.post("profile_get");
  assert.equal(result.status, 409);
  assert.deepEqual(await result.json(), { error: "conflict" });

  for (const [status, expectedStatus, error] of [[400, 400, "invalid"], [200, 502, "unavailable"]]) {
    reply = (res) => res.status(status).json({ error: "full" });
    result = await set();
    assert.equal(result.status, expectedStatus);
    assert.deepEqual(await result.json(), { error });
  }
});

test("gateway errors, redirects, extra fields and oversized bodies fail closed", async (t) => {
  let reply,
    redirected = false;
  const { signIn, origin } = await fixture(t, {
    gateway() {
      const app = express();
      app.post("/v1/calorie-tracker/profile_get", (_req, res) => reply(res));
      app.all("/redirect", (_req, res) => {
        redirected = true;
        res.json({ timezone: null });
      });
      return app;
    },
  });
  const a = await signIn();
  for (const status of [400, 401, 403, 404, 409, 413, 429, 500, 503]) {
    reply = (res) => res.status(status).json({ error: "internal-detail" });
    const result = await a.post("profile_get");
    assert.equal(result.status, status >= 500 ? 502 : status);
    assert.doesNotMatch(await result.text(), /internal-detail/);
    assert.equal(result.headers.get("cache-control"), "no-store");
  }
  const output = '{"timezone":null}';
  for (reply of [
    (res) => res.redirect(307, "/redirect"),
    (res) => res.json({ owner: "other", timezone: null }),
    (res) => res.type("text").send(output),
    (res) => res.type("json").send("{"),
    (res) => res.type("json").send(output.padEnd(3 * 1024 * 1024 + 1)),
  ]) {
    const result = await a.post("profile_get");
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { error: "unavailable" });
  }
  assert.equal(redirected, false);
  reply = (res) => res.type("json").send(output.padEnd(3 * 1024 * 1024));
  const atLimit = await fetch(origin + "/api/browser/profile_get", {
    headers: a.headers,
    method: "POST",
    body: "{}".padEnd(128 * 1024),
  });
  assert.equal(atLimit.status, 200);
  assert.deepEqual(await atLimit.json(), { timezone: null });
});
