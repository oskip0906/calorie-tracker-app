import test from "node:test";
import assert from "node:assert/strict";
import { createClient, getSession } from "../../dist/web/api.js";
import { fixture } from "../helpers.mjs";

test("journal reuse is bounded by age, capacity, login, and observed period changes", async (t) => {
  let now = Date.now();
  t.mock.method(Date, "now", () => now);
  let active = true;
  const client = (csrf) =>
    createClient(
      { csrf, expires_at: new Date(now + 60000).toISOString() },
      () => active,
      () => {},
    ).journal;
  const alice = client("alice");
  const bob = client("bob");
  const day = "2026-01-07";
  const page = {
    timezone: "UTC",
    version: "one",
    days: [{ day, count: 1, total_kcal: 200 }],
    meals: [{ day, id: "toast", revision: 1 }],
  };
  for (let i = 1; i <= 7; i++) alice.remember("2026-01-0" + i, false, page, now);
  assert.equal(alice.page("2026-01-01", false), undefined);
  assert.equal(alice.page(day, false).data, page);
  assert.equal(alice.page(day, true), undefined);
  assert.equal(bob.page(day, false), undefined);
  const edited = { ...page, version: "week", meals: [{ ...page.meals[0], revision: 2 }] };
  alice.remember(day, true, edited, now);
  assert.equal(alice.page(day, false), undefined);
  alice.remember(day, false, { ...edited, timezone: "Asia/Tokyo" }, now);
  assert.equal(alice.page(day, true), undefined);
  now += 9999;
  assert.ok(alice.page(day, false));
  now++;
  assert.equal(alice.page(day, false), undefined);
  alice.remember(day, false, page, now);
  active = false;
  assert.equal(alice.page(day, false), undefined);
});

test("journal reads coalesce goals, drop failures and fence late replies across writes", async (t) => {
  const db = createClient(
    { csrf: "one", expires_at: new Date(Date.now() + 60000).toISOString() },
    () => true,
    () => {},
  );
  const { journal } = db;
  let calls = 0;
  let release;
  t.mock.method(globalThis, "fetch", async (url) => {
    if (!url.endsWith("/goal_get")) throw Error("write response lost");
    calls++;
    if (calls === 1) return Response.json({}, { status: 503 });
    return new Promise((resolve) => {
      release = () => resolve(Response.json({ kcal: 500, version: "old" }));
    });
  });
  assert.equal(await journal.goal(), null);
  const first = journal.goal();
  const second = journal.goal();
  assert.equal(calls, 2);
  await db.rpc("goal_set", {});
  const saved = { kcal: 1000, version: "new" };
  journal.saved(saved);
  release();
  await Promise.all([first, second]);
  assert.deepEqual(await journal.goal(), saved);
  for (const op of ["meal_create", "meal_update", "meal_delete", "profile_set"]) {
    journal.remember("day", true, { days: [] }, Date.now());
    assert.equal((await db.rpc(op, {})).status, 0);
    assert.equal(journal.page("day", true), undefined);
  }
});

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
