import assert from "node:assert/strict";
import test from "node:test";
import { cookie, fixture } from "../helpers.mjs";

async function failed(response) {
  const result = await response;
  assert.equal(result.status, 303);
  assert.equal(result.headers.get("location"), "/?signin=failed");
  assert.equal(cookie(result, "tracker-session"), undefined);
  assert.equal(cookie(result, "tracker-login"), "tracker-login=");
}

test("code flow binds state, nonce and S256 challenge to the browser and consumes the code", async (t) => {
  const { begin, finish, origin } = await fixture(t);
  const first = await begin();
  const other = await begin("bob");
  const params = first.url.searchParams;
  assert.equal(params.get("response_type"), "code");
  assert.equal(params.get("redirect_uri"), origin + "/api/callback");
  assert.equal(params.get("scope"), "openid offline_access");
  assert.equal(params.get("prompt"), "consent");
  assert.equal(params.has("access_type"), false);
  assert.equal(params.get("code_challenge_method"), "S256");
  for (const name of ["state", "nonce", "code_challenge"]) {
    assert.match(params.get(name), /^[\w-]{43}$/);
    assert.notEqual(params.get(name), other.url.searchParams.get(name));
    assert.ok(!first.login.includes(params.get(name)));
  }
  assert.match(first.start.headers.get("set-cookie"), /HttpOnly; SameSite=Lax/);
  assert.ok(!params.has("code_verifier"));
  await failed(finish({ ...first, login: "" }));
  await failed(finish({ ...first, login: other.login }));
  await failed(finish({ ...first, login: first.login + "x" }));
  const result = await finish(first);
  assert.equal(result.headers.get("location"), "/");
  assert.ok(cookie(result, "tracker-session"));
  await failed(finish(first));
  const swapped = await begin();
  swapped.callback.searchParams.set("code", other.callback.searchParams.get("code"));
  await failed(finish(swapped));
  const cross = await fetch(origin + "/api/login", {
    headers: { Origin: "https://wrong.invalid" },
    redirect: "manual",
  });
  assert.equal(cross.status, 403);
});

test("fails closed on invalid issuer, audience, subject, expiry, authorized party or nonce", async (t) => {
  let change;
  const { begin, finish } = await fixture(t, { alterClaims: (claims) => ({ ...claims, ...change }) });
  for (change of [
    { iss: "https://attacker.invalid" },
    { aud: "another-client" },
    { exp: 1 },
    { sub: "" },
    { nonce: "wrong" },
    { nonce: undefined },
    { azp: "different" },
  ])
    await failed(finish(await begin()));
});

test("a provider ID token with the wrong signature cannot establish a session", async (t) => {
  const { begin, finish, config } = await fixture(t);
  const login = await begin();
  const request = globalThis.fetch;
  let changed = false;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const response = await request(url, init);
    if (String(url) !== config.OIDC_ISSUER + "/token") return response;
    const body = await response.json();
    const [head, payload, signature] = body.id_token.split(".");
    body.id_token = [head, payload, (signature[0] === "A" ? "B" : "A") + signature.slice(1)].join(".");
    changed = true;
    return Response.json(body);
  });
  await failed(finish(login));
  assert.equal(changed, true);
});

test("session cookies, same-origin JSON, CSRF and browser/agent separation", async (t) => {
  const { origin, signIn } = await fixture(t);
  const a = await signIn();
  const b = await signIn("bob");
  assert.notEqual(a.info.csrf, b.info.csrf);
  assert.deepEqual(Object.keys(a.info).sort(), ["authenticated", "csrf", "expires_at"]);
  assert.match(a.info.csrf, /^[a-f0-9]{64}$/);
  assert.match(a.response.headers.get("set-cookie"), /HttpOnly; SameSite=Strict/);
  assert.ok(!a.headers.Cookie.includes(a.info.csrf));
  const proof = (user) => user.headers.Cookie.split("; ").find((s) => s.startsWith("tracker-tokens-"));
  const renamed = proof(a).split("=")[0] + "=" + proof(b).split("=")[1];
  const post = (path, edits = {}, body = "{}") => {
    const headers = new Headers(a.headers);
    for (const [key, value] of Object.entries(edits)) value ? headers.set(key, value) : headers.delete(key);
    return fetch(origin + "/api/" + path, { method: "POST", headers, body });
  };
  for (const path of ["browser/profile_get", "logout"]) {
    for (const change of [
      { Origin: "" },
      { Origin: "https://tracker.invalid" },
      { "X-CSRF-Token": "" },
      { "X-CSRF-Token": b.info.csrf },
      { "X-Agent-Token": "a".repeat(64) },
    ])
      assert.equal((await post(path, change)).status, 403);
    for (const Cookie of [
      null,
      "tracker-session=invalid",
      ...a.headers.Cookie.split("; "),
      a.headers.Cookie.replace(proof(a), proof(b)),
      a.headers.Cookie.replace(proof(a), renamed),
      a.headers.Cookie + "x",
      a.headers.Cookie + "; " + b.headers.Cookie,
    ])
      assert.equal((await post(path, { Cookie })).status, 401);
    assert.equal((await post(path, { "Content-Type": "text/plain" })).status, 400);
    assert.equal((await post(path, { Authorization: "Bearer invalid" })).status, 400);
    assert.equal((await post(path, {}, '{"owner":"other"}')).status, 400);
    assert.equal((await post(path, {}, "[]")).status, 400);
    assert.equal((await post(path, {}, "{")).status, 400);
    assert.equal((await post(path, {}, JSON.stringify({ junk: "x".repeat(128 * 1024) }))).status, 413);
  }
  for (const op of ["agent_save", "constructor", "__proto__", "sql"])
    assert.equal((await post("browser/" + op)).status, 404);
  assert.equal((await post("agent/agent_status", { "X-Agent-Token": "a".repeat(64) })).status, 404);
  assert.equal(
    (await post("agent/profile_get", { Cookie: "", Origin: "", "X-Agent-Token": "a".repeat(64) })).status,
    404,
  );
  assert.equal((await post("browser/profile_get")).status, 200);
  const logout = await post("logout");
  assert.deepEqual(await logout.json(), { ok: true });
  assert.equal(cookie(logout, "tracker-session"), "tracker-session=");
  assert.equal(cookie(logout, "tracker-login"), "tracker-login=");
});
