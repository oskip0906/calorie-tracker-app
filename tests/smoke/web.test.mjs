import test from "node:test";
import assert from "node:assert/strict";
import { createClient, getSession } from "../../dist/web/api.js";
import { fixture } from "../helpers.mjs";

test("session expiry, access denial and explicit sign-out have distinct exits", async (t) => {
  const session = { csrf: "test", expires_at: new Date(Date.now() + 60000).toISOString() };
  const exits = [];
  const db = createClient(
    session,
    () => true,
    (reason) => exits.push(reason),
  );
  const replies = [
    Response.json({ error: "forbidden" }, { status: 403 }),
    Response.json({ error: "csrf" }, { status: 403 }),
    Response.json({ error: "unauthorized" }, { status: 401 }),
    Response.json({ ok: true }),
  ];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  for (let i = 0; i < 3; i++) await db.rpc("profile_get", {});
  await db.logout();
  assert.deepEqual(exits, ["denied", "expired", "expired", "logout"]);
});

test("a late private response is discarded after the session ends", async (t) => {
  let active = true;
  const db = createClient(
    { csrf: "test", expires_at: new Date(Date.now() + 60000).toISOString() },
    () => active,
    () => {},
  );
  t.mock.method(globalThis, "fetch", async () => {
    active = false;
    return Response.json({ timezone: "America/Toronto" });
  });
  assert.equal((await db.rpc("profile_get", {})).data, null);
});

test("browser transport sends same-origin JSON and ends a stale session before a cross-account write", async (t) => {
  const { signIn, origin } = await fixture(t);
  const a = await signIn();
  const b = await signIn("bob");
  const request = globalThis.fetch;
  let cookie = a.headers.Cookie;
  let active = true;
  let calls = 0;
  // Supply the cookie jar and origin a browser normally manages. Keep the
  // application server, ID token verification and gateway on real loopback HTTP.
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (typeof url !== "string" || !url.startsWith("/")) return request(url, init);
    calls++;
    assert.equal(init.mode, "same-origin");
    assert.equal(init.redirect, "error");
    assert.equal(init.cache, "no-store");
    const headers = new Headers(init.headers);
    headers.set("Cookie", cookie);
    if (init.method === "POST") {
      assert.equal(init.referrerPolicy, "same-origin");
      assert.equal(headers.get("Content-Type"), "application/json");
      headers.set("Origin", origin);
    }
    return request(origin + url, { ...init, headers });
  });
  const db = createClient(
    await getSession(),
    () => active,
    () => {
      active = false;
    },
  );
  assert.equal((await db.rpc("profile_set", { timezone: "UTC" })).status, 200);
  cookie = b.headers.Cookie;
  assert.equal((await db.rpc("profile_set", { timezone: "America/Toronto" })).status, 403);
  assert.equal(active, false);
  assert.equal((await db.rpc("profile_get", {})).status, 401);
  assert.equal(calls, 3);
  assert.deepEqual(await b("profile_get"), { timezone: null });
  const resumed = createClient(
    { ...b.info, expires_at: new Date(0).toISOString() },
    () => true,
    () => {},
  );
  assert.equal((await resumed.rpc("profile_get", {})).status, 200);
  assert.equal(calls, 5); // Session check, then one request with the same login.
  cookie = a.headers.Cookie;
  const stale = createClient(
    { ...b.info, expires_at: new Date(0).toISOString() },
    () => true,
    () => {},
  );
  assert.equal((await stale.rpc("profile_set", { timezone: "UTC" })).status, 401);
  assert.equal(calls, 6); // Only the check. The editor's original login is gone.
});

test("an expired tab shares its session check and never resends a failed write", async (t) => {
  const session = { authenticated: true, csrf: "same", expires_at: new Date(0).toISOString() };
  const exits = [];
  const db = createClient(session, () => true, (reason) => exits.push(reason));
  const calls = [];
  t.mock.method(globalThis, "fetch", async (path) => {
    calls.push(path);
    if (path === "/api/session")
      return Response.json({ ...session, expires_at: new Date(Date.now() + 3600000).toISOString() });
    throw Error("Lost reply");
  });
  const [, result] = await Promise.all([db.verify(), db.rpc("meal_create", {})]);
  assert.equal(result.status, 0);
  assert.ok(db.expiresAt() > Date.now());
  assert.deepEqual(calls, ["/api/session", "/api/browser/meal_create"]);
  assert.deepEqual(exits, []);
});
