import assert from "node:assert/strict";
import test from "node:test";
import { applyCookies, cookie, fixture } from "../helpers.mjs";

const hour = 3600_000;
const meal = {
  label: "Lunch",
  occurred_at: "2026-04-01T12:00:00Z",
  items: [{ food: "Soup", portion: "1 bowl", kcal: 120 }],
};

function clock(t) {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  return (ms) => t.mock.timers.tick(ms);
}

for (const action of ["sign-out", "account switch"]) {
  test(`a late refresh cannot undo ${action} without browser locks`, { timeout: 8000 }, async (t) => {
    const tick = clock(t);
    const { origin, config, signIn } = await fixture(t);
    const alice = await signIn();
    await alice("profile_set", { timezone: "UTC" });
    let jar = alice.headers.Cookie;
    const check = () => fetch(origin + "/api/session", { headers: { Cookie: jar } });
    const request = globalThis.fetch;
    const started = Promise.withResolvers();
    const release = Promise.withResolvers();
    t.mock.method(globalThis, "fetch", async (url, init) => {
      if (String(url) === config.OIDC_ISSUER + "/token" && new URLSearchParams(init.body).has("refresh_token")) {
        started.resolve();
        await release.promise;
      }
      return request(url, init);
    });
    tick(hour);
    const pending = check();
    let bob;
    try {
      await started.promise;
      if (action === "sign-out") {
        const logout = await fetch(origin + "/api/logout", {
          method: "POST", headers: alice.headers, body: "{}",
        });
        assert.equal(logout.status, 200);
        jar = applyCookies(logout, jar);
      } else {
        bob = await signIn("bob");
        await bob("profile_set", { timezone: "Asia/Tokyo" });
        jar = applyCookies(bob.response, jar);
      }
    } finally {
      release.resolve();
    }
    const late = await pending;
    assert.equal((await late.json()).authenticated, true);
    assert.match(late.headers.get("set-cookie"), /^tracker-tokens-[0-9a-f]{32}=[^;]/);
    assert.equal(cookie(late, "tracker-session"), undefined);
    jar = applyCookies(late, jar);
    const current = await check();
    assert.match(current.headers.get("set-cookie"), /^tracker-tokens-[0-9a-f]{32}=;/);
    const info = await current.json();
    assert.ok(info.csrf === bob?.info.csrf, "the late response must not restore the old account");
    assert.equal(info.authenticated, !!bob);
    const sorted = (header) => header.split("; ").sort().join("; ");
    assert.ok(sorted(applyCookies(current, jar)) === sorted(bob?.headers.Cookie ?? ""));
    alice.headers.Cookie = jar;
    assert.equal((await alice.post("profile_set", { timezone: "UTC" })).status, bob ? 403 : 401);
    if (bob) {
      bob.headers.Cookie = applyCookies(current, jar);
      assert.equal((await bob("profile_get")).timezone, "Asia/Tokyo");
    }
  });
}

test("early renewal and an expired write use rotated credentials and keep tokens private", async (t) => {
  const tick = clock(t);
  const { signIn, origin, config } = await fixture(t);
  const request = globalThis.fetch;
  const grants = [];
  const sent = [];
  const proofs = [];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === config.OIDC_ISSUER + "/token") {
      const form = new URLSearchParams(init.body);
      if (form.has("refresh_token")) sent.push(form.get("refresh_token"));
      const result = await request(url, init);
      grants.push(await result.clone().json());
      return result;
    }
    if (String(url).startsWith(config.GATEWAY_ORIGIN + "/")) {
      const headers = new Headers(init.headers);
      proofs.push({
        path: new URL(url).pathname.split("/").at(-1),
        bearer: headers.get("Authorization"),
        raw: JSON.stringify([...headers]) + init.body,
      });
    }
    return request(url, init);
  });
  const db = await signIn();
  const session = () => fetch(origin + "/api/session", { headers: { Cookie: db.headers.Cookie } });
  const publicData = [db.response.headers.get("set-cookie"), JSON.stringify(db.info)];
  await db("profile_set", { timezone: "UTC" });
  tick(hour - 60000);
  assert.deepEqual(await (await session()).json(), db.info);
  assert.equal(grants.length, 1);
  tick(45000);
  const early = await session();
  db.headers.Cookie = applyCookies(early, db.headers.Cookie);
  const info = await early.json();
  assert.equal(info.csrf, db.info.csrf);
  assert.deepEqual(Object.keys(info).sort(), ["authenticated", "csrf", "expires_at"]);
  assert.ok(Date.parse(info.expires_at) > Date.parse(db.info.expires_at));
  const expiry = (response) => response.headers.getSetCookie()
    .find((header) => header.startsWith("tracker-tokens-"))
    ?.match(/Expires=([^;]+)/)?.[1];
  assert.ok(expiry(early) && expiry(early) === expiry(db.response));
  assert.match(early.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  publicData.push(db.headers.Cookie, JSON.stringify(info));

  tick(hour + 1000);
  const saved = await db.post("meal_create", { meal });
  assert.equal(saved.status, 200);
  db.headers.Cookie = applyCookies(saved, db.headers.Cookie);
  publicData.push(db.headers.Cookie, await saved.text());
  const page = await db("history", {
    ending: "2026-04-01", week: false, cursor_time: null, cursor_id: null,
  });
  assert.equal(page.meals.length, 1);
  assert.equal(grants.length, 3);
  assert.equal(sent.length, 2);
  assert.ok(sent[0] !== sent[1] && sent.every((token, i) => token === grants[i].refresh_token));
  assert.deepEqual(proofs.map((p) => p.path), ["profile_set", "meal_create", "history"]);
  assert.ok(proofs[1].bearer === "Bearer " + grants[2].id_token);
  for (const { id_token, access_token, refresh_token } of grants) {
    for (const value of [id_token, access_token, refresh_token])
      assert.ok(value && !publicData.some((text) => text.includes(value)));
    assert.ok(proofs.every(({ raw }) => !raw.includes(refresh_token) && !raw.includes(access_token)));
  }
});

test("a gateway 401 permits one renewed read, but never replays a write", async (t) => {
  const { config, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const request = globalThis.fetch;
  let reads = 0, writes = 0, exchanges = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === config.OIDC_ISSUER + "/token") exchanges++;
    if (String(url).startsWith(config.GATEWAY_ORIGIN + "/")) {
      if (String(url).endsWith("/profile_get") && ++reads === 1)
        return Response.json({ error: "unauthorized" }, { status: 401 });
      if (String(url).endsWith("/meal_create")) {
        writes++;
        // Lose the real reply after admission. Even this case must save once.
        await (await request(url, init)).json();
        return Response.json({ error: "unauthorized" }, { status: 401 });
      }
    }
    return request(url, init);
  });
  const profile = await db.post("profile_get");
  assert.deepEqual(await profile.json(), { timezone: "UTC" });
  db.headers.Cookie = applyCookies(profile, db.headers.Cookie);
  const outcome = await db.post("meal_create", { meal });
  assert.equal(outcome.status, 502);
  assert.deepEqual(await outcome.json(), { error: "unavailable" });
  db.headers.Cookie = applyCookies(outcome, db.headers.Cookie);
  const page = await db("history", {
    ending: "2026-04-01", week: false, cursor_time: null, cursor_id: null,
  });
  assert.equal(page.meals.length, 1);
  assert.deepEqual({ reads, writes, exchanges }, { reads: 2, writes: 1, exchanges: 2 });
});

test("concurrent session checks share the same single-use grant", { timeout: 5000 }, async (t) => {
  const tick = clock(t);
  const { signIn, origin, config } = await fixture(t);
  const db = await signIn();
  const request = globalThis.fetch;
  let exchanges = 0;
  const started = Promise.withResolvers();
  const release = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === config.OIDC_ISSUER + "/token") {
      exchanges++;
      started.resolve();
      await release.promise;
    }
    return request(url, init);
  });
  tick(hour);
  const check = () => fetch(origin + "/api/session", { headers: db.headers });
  const first = check();
  await started.promise;
  const second = check();
  // A later round-trip makes sure the two requests can overlap.
  await fetch(origin + "/api/health");
  release.resolve();
  for (const response of await Promise.all([first, second])) {
    assert.equal((await response.json()).csrf, db.info.csrf);
    assert.match(response.headers.get("set-cookie"), /^tracker-tokens-[0-9a-f]{32}=[^;]/);
  }
  assert.equal(exchanges, 1);
});

test("refused or invalid renewal clears the session before admitting any write", async (t) => {
  const tick = clock(t);
  let change;
  const { signIn, config, origin } = await fixture(t, {
    alterClaims: (claims) => ({ ...claims, ...change }),
  });
  const request = globalThis.fetch;
  let fault, exchanges = 0, writes = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).startsWith(config.GATEWAY_ORIGIN + "/")) writes++;
    if (String(url) !== config.OIDC_ISSUER + "/token" || !new URLSearchParams(init.body).has("refresh_token"))
      return request(url, init);
    exchanges++;
    if (fault === "refused")
      return Response.json({ error: "invalid_grant", error_description: "private" }, { status: 400 });
    if (fault === "network") throw Error("private");
    const body = await (await request(url, init)).json();
    if (fault === "missing") delete body.id_token;
    if (fault === "signature") body.id_token = body.id_token.split(".").slice(0, 2).join(".") + ".AAAA";
    if (fault === "oversized") body.refresh_token = "x".repeat(4000);
    return Response.json(body);
  });
  for (const problem of [
    "refused", "network", "missing", "signature", "oversized",
    { sub: "bob" }, { iss: "https://wrong.invalid" }, { aud: "other" }, { azp: "other" },
    { nonce: "other" }, { exp: 1 }, { iat: Math.floor(Date.now() / 1000) + 100 * 3600 },
  ]) {
    change = undefined;
    const db = await signIn();
    tick(hour);
    fault = problem;
    change = typeof problem === "object" ? problem : undefined;
    const before = exchanges;
    const response = await db.post("meal_create", { meal });
    assert.equal(exchanges, before + 1);
    assert.equal(response.status, 401);
    assert.deepEqual(await response.json(), { error: "unauthorized" });
    assert.match(response.headers.get("set-cookie"), /^tracker-tokens-[0-9a-f]{32}=;/);
    const remaining = applyCookies(response, db.headers.Cookie);
    assert.ok(remaining === cookie(db.response, "tracker-session"));
  }
  change = undefined;
  const db = await signIn();
  tick(hour);
  fault = "refused";
  const result = await fetch(origin + "/api/session", { headers: db.headers });
  assert.deepEqual(await result.json(), { authenticated: false });
  assert.ok(applyCookies(result, db.headers.Cookie) === cookie(db.response, "tracker-session"));
  assert.equal(writes, 0);
});

test("CSRF failures and sign-out never spend a refresh token", async (t) => {
  const tick = clock(t);
  const { origin, signIn, config } = await fixture(t);
  const db = await signIn();
  tick(hour);
  const request = globalThis.fetch;
  let exchanges = 0;
  t.mock.method(globalThis, "fetch", (url, init) => {
    if (String(url) === config.OIDC_ISSUER + "/token") exchanges++;
    return request(url, init);
  });
  const send = (name, headers) => fetch(origin + "/api/" + name, {
    method: "POST", headers: { ...db.headers, ...headers }, body: "{}",
  });
  assert.equal((await send("browser/profile_get", { "X-CSRF-Token": "a".repeat(64) })).status, 403);
  assert.equal((await send("browser/profile_get", { "X-Agent-Token": "" })).status, 403);
  const cross = await fetch(origin + "/api/session", {
    headers: { ...db.headers, Origin: "https://other.invalid" },
  });
  assert.equal(cross.status, 403);
  const logout = await send("logout");
  assert.equal(logout.status, 200);
  assert.equal(cookie(logout, "tracker-session"), "tracker-session=");
  assert.equal(applyCookies(logout, db.headers.Cookie), "");
  tick(31 * 24 * hour);
  assert.deepEqual(await (await fetch(origin + "/api/session", { headers: db.headers })).json(), {
    authenticated: false,
  });
  assert.equal(exchanges, 0);
});
