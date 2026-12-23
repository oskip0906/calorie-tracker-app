import assert from "node:assert/strict";
import { createHash, hkdfSync, randomBytes } from "node:crypto";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import { EncryptJWT } from "jose";
import { createApp } from "../../dist/server/app.js";
import { createGateway } from "../../scripts/gateway.mjs";
import { fixture } from "../helpers.mjs";
import { beginRemote, connectRemote } from "../remote.mjs";

const json = (data, extra = {}) => ({
  method: "POST",
  headers: { "Content-Type": "application/json", ...extra },
  body: JSON.stringify(data),
});
const issue = (origin, fields, headers) =>
  fetch(origin + "/oauth/token", {
    method: "POST",
    headers,
    body: new URLSearchParams(fields),
    redirect: "error",
  });
const proof = (flow, code) => ({
  grant_type: "authorization_code",
  client_id: flow.saved.registration.client_id,
  code,
  code_verifier: flow.saved.verifier,
  redirect_uri: flow.saved.url.searchParams.get("redirect_uri"),
  resource: flow.saved.url.searchParams.get("resource"),
});
const refresh = (flow, tokens = flow.saved.tokens) => ({
  grant_type: "refresh_token",
  client_id: flow.saved.registration.client_id,
  refresh_token: tokens.refresh_token,
  resource: flow.saved.url.searchParams.get("resource"),
});
const ping = (origin, token, extra = {}) =>
  fetch(
    origin + "/mcp",
    json(
      {
        jsonrpc: "2.0",
        id: 1,
        method: "ping",
      },
      { Accept: "application/json, text/event-stream", Authorization: "Bearer " + token, ...extra },
    ),
  );

test("discovery is public, other endpoints reject mixed credentials and unsafe headers", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  const issuer = await (await fetch(origin + "/.well-known/oauth-authorization-server")).json();
  assert.deepEqual(issuer.grant_types_supported, ["authorization_code", "refresh_token"]);
  assert.deepEqual(issuer.scopes_supported, ["journal", "offline_access"]);
  const unauthorized = await fetch(origin + "/mcp");
  assert.equal(unauthorized.status, 401);
  assert.ok(
    unauthorized.headers
      .get("www-authenticate")
      .includes('resource_metadata="' + origin + '/.well-known/oauth-protected-resource/mcp"'),
  );
  for (const suffix of ["", "/mcp"]) {
    const metadata = await fetch(origin + "/.well-known/oauth-protected-resource" + suffix, {
      headers: { "X-Forwarded-Host": "spoof.test" },
    });
    const body = await metadata.json();
    assert.equal(body.resource, origin + "/mcp");
    assert.deepEqual(body.authorization_servers, [origin]);
  }
  assert.equal((await ping(origin, "invalid")).status, 401);
  assert.equal((await ping(origin, "invalid", { Origin: "https://other.invalid" })).status, 403);
  assert.equal((await ping(origin, "invalid", { Cookie: db.headers.Cookie })).status, 400);
  assert.equal((await ping(origin, "invalid", { "X-Agent-Token": "a".repeat(64) })).status, 400);
  assert.equal(
    (await db.post("connection_request", { decision: "approve", code: "0123456789AB" })).status,
    404,
  );
  assert.equal((await db.post("revoke_access", { code: "0123456789AB" })).status, 400);
  assert.equal((await db.post("agent_request_access")).status, 404);
  assert.equal(
    (await fetch(origin + "/api/agent/agent_request_access", json({}, { "X-Agent-Token": "a".repeat(64) })))
      .status,
    404,
  );
  assert.equal(
    (await fetch(origin + "/api/session", { headers: { Authorization: "Bearer invalid" } })).status,
    400,
  );
  assert.equal((await issue(origin, {}, { Origin: "https://other.invalid" })).status, 403);
  assert.equal((await fetch(origin + "/oauth/token", json({}))).status, 400);
  const unsupported = await issue(origin, { grant_type: "client_credentials" });
  assert.deepEqual(await unsupported.json(), { error: "unsupported_grant_type" });
  assert.equal(
    (await fetch(origin + "/oauth/register", json({}, { Authorization: "Bearer invalid" }))).status,
    400,
  );
});

test("rejects unsafe registration, changed redirect, wrong resource or scope and missing S256", async (t) => {
  const { origin, signIn } = await fixture(t);
  for (const uri of [
    "http://agent.invalid",
    "http://127.1/",
    "https://user@agent.invalid",
    "https://example.org/#frag",
    "javascript:bad",
    "//example.org",
    "http://localhost.evil.invalid/",
    "https://a.invalid/cb?code=bad",
  ]) {
    const res = await fetch(origin + "/oauth/register", json({ redirect_uris: [uri] }));
    assert.equal(res.status, 400, uri);
    assert.equal((await res.json()).error, "invalid_redirect_uri");
  }
  for (const fields of [
    { client_name: " M2:reserved" },
    { client_name: "MR2:reserved" },
    { grant_types: ["refresh_token"] },
    { grant_types: ["authorization_code"], scope: "journal offline_access" },
  ]) {
    const res = await fetch(origin + "/oauth/register", json({
      redirect_uris: ["https://agent.invalid/callback"], ...fields,
    }));
    assert.equal(res.status, 400);
    assert.deepEqual(await res.json(), { error: "invalid_client_metadata" });
  }
  const flow = await beginRemote(t, origin);
  for (const [key, value] of [
    ["redirect_uri", "http://127.0.0.1:46991/other"],
    ["redirect_uri", "https://other.invalid"],
    ["code_challenge_method", "plain"],
    ["code_challenge", ""],
    ["response_type", "token"],
    ["client_id", flow.saved.registration.client_id + "extra"],
    ["scope", "journal delete"],
    ["resource", origin + "/api"],
    ["state", null],
  ]) {
    const url = new URL(flow.saved.url);
    if (value === null) url.searchParams.append(key, "duplicate");
    else url.searchParams.set(key, value);
    const res = await fetch(url, { redirect: "manual" });
    assert.equal(res.status, 400, key);
    assert.equal(res.headers.get("location"), null);
  }
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const decision = { ticket: flow.ticket, decision: "approve_ongoing" };
  assert.equal((await fetch(origin + "/api/browser/consent_decide", json(decision))).status, 401);
  for (const headers of [{ Origin: "https://other.invalid" }, { "X-CSRF-Token": "a".repeat(64) }]) {
    const res = await fetch(
      origin + "/api/browser/consent_decide",
      json(decision, { ...db.headers, ...headers }),
    );
    assert.equal(res.status, 403);
  }
  assert.equal(
    (await db.post("consent_decide", { ...decision, redirect_uri: "https://other.invalid/" })).status,
    400,
  );
  assert.equal((await db.post("consent_decide", { ...decision, ticket: flow.ticket + "bad" })).status, 400);
  // A cached browser still showing "Allow for 24 hours" cannot grant ongoing access.
  assert.equal((await db.post("consent_decide", { ...decision, decision: "approve" })).status, 400);
  assert.deepEqual(await db("grants_list"), { grants: [] });
});

// A separate listener, app instance and runtime share only the configuration
// and gateway. Send the configured Host just like successive serverless calls.
async function secondInstance(t, config) {
  const server = createApp(config).listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server[Symbol.asyncDispose]());
  return async (fields) => {
    const req = request({
      hostname: "127.0.0.1",
      port: server.address().port,
      method: "POST",
      path: "/oauth/token",
      headers: { Host: new URL(config.APP_ORIGIN).host, "Content-Type": "application/x-www-form-urlencoded" },
    });
    req.end(new URLSearchParams(fields).toString());
    const [res] = await once(req, "response");
    const chunks = [];
    for await (const chunk of res) chunks.push(chunk);
    return new Response(Buffer.concat(chunks), { status: res.statusCode });
  };
}

test("client, PKCE and redirect are bound, only one instance can redeem and revocation stops access", async (t) => {
  const { origin, signIn, config } = await fixture(t);
  const second = await secondInstance(t, config);
  const flow = await beginRemote(t, origin);
  const other = await beginRemote(t, origin);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const code = await flow.approve(db);
  const fields = proof(flow, code);
  for (const change of [
    { code_verifier: "x".repeat(43) },
    { code_verifier: "" },
    { redirect_uri: fields.redirect_uri + "/other" },
    { client_id: other.saved.registration.client_id },
    { resource: origin + "/other" },
    { code: flow.ticket },
  ])
    assert.equal((await issue(origin, { ...fields, ...change })).status, 400);
  const results = await Promise.all([issue(origin, fields), second(fields)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const tokens = await results.find((r) => r.ok).json();
  assert.deepEqual(Object.keys(tokens).sort(), ["access_token", "expires_in", "refresh_token", "scope", "token_type"]);
  assert.equal(tokens.expires_in, 900);
  assert.equal((await second(fields)).status, 400);
  for (const value of [code, flow.ticket, fields.client_id, tokens.refresh_token]) {
    assert.equal((await ping(origin, value)).status, 401);
  }
  assert.equal((await ping(origin, tokens.access_token)).status, 200);
  assert.deepEqual(flow.saved.registration.grant_types, ["authorization_code", "refresh_token"]);
  const renew = refresh(flow, tokens);
  for (const change of [
    { client_id: other.saved.registration.client_id },
    { resource: origin + "/other" },
    { scope: "journal delete" },
    { code },
    { code_verifier: fields.code_verifier },
    { refresh_token: tokens.access_token },
    { refresh_token: code },
    { refresh_token: tokens.refresh_token + "extra" },
  ]) assert.equal((await second({ ...renew, ...change })).status, 400);
  const renewed = await Promise.all([second(renew), issue(origin, renew)]);
  assert.deepEqual(renewed.map((r) => r.status).sort(), [200, 400]);
  const latest = await renewed.find((r) => r.ok).json();
  assert.notEqual(latest.refresh_token, tokens.refresh_token);
  assert.equal((await ping(origin, latest.access_token)).status, 200);
  const [grant] = (await db("grants_list")).grants;
  await db("revoke_access", { id: grant.id });
  assert.equal((await ping(origin, tokens.access_token)).status, 401);
  assert.equal((await ping(origin, latest.access_token)).status, 401);
  const refused = await second(refresh(flow, latest));
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "invalid_grant" });
  assert.deepEqual(await db("grants_list"), { grants: [] });
});

test("confidential clients must use their registered method and secret", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  for (const method of ["client_secret_basic", "client_secret_post"]) {
    const flow = await beginRemote(t, origin, method);
    const code = await flow.approve(db);
    const fields = proof(flow, code);
    assert.equal((await issue(origin, fields)).status, 401);
    assert.equal((await issue(origin, { ...fields, client_secret: "wrong" })).status, 401);
    const agent = await flow.finish(code);
    assert.equal((await agent("connection_status")).status, "connected");
    const renew = refresh(flow);
    assert.equal((await issue(origin, renew)).status, 401);
    assert.equal((await issue(origin, { ...renew, client_secret: "wrong" })).status, 401);
    const { client_id, client_secret } = flow.saved.registration;
    const headers = { Authorization: "Basic " + Buffer.from(client_id + ":" + client_secret).toString("base64") };
    const post = { ...renew, client_secret };
    const basic = { ...renew };
    delete basic.client_id;
    const basicMethod = method === "client_secret_basic";
    assert.equal((await (basicMethod ? issue(origin, post) : issue(origin, basic, headers))).status, 401);
    assert.equal((await (basicMethod ? issue(origin, basic, headers) : issue(origin, post))).status, 200);
  }
});

test("offline_access is optional, bound to consent and cannot be added at renewal", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const flow = await beginRemote(t, origin);
  const authorize = async (scope) => {
    const url = new URL(flow.saved.url);
    url.searchParams.set("scope", scope);
    const start = await fetch(url, { redirect: "manual" });
    const ticket = start.headers.get("location").split("=")[1];
    const decision = await db("consent_decide", { ticket, decision: "approve_ongoing" });
    const code = new URL(decision.redirect_uri).searchParams.get("code");
    return (await issue(origin, proof(flow, code))).json();
  };
  const offline = await authorize("offline_access journal");
  assert.equal(offline.scope, "journal offline_access");
  const replacement = await issue(origin, refresh(flow, offline));
  assert.equal((await replacement.json()).scope, offline.scope);
  const regular = await authorize("journal");
  const renewal = refresh(flow, regular);
  assert.equal((await issue(origin, { ...renewal, scope: "journal offline_access" })).status, 400);
  assert.equal((await issue(origin, renewal)).status, 200);
});

test("renewal fails closed on a gateway limit or a revoke between status check and rotation", async (t) => {
  const { origin, config, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const flow = await beginRemote(t, origin);
  await flow.finish(await flow.approve(db));
  const [grant] = (await db("grants_list")).grants;
  const send = globalThis.fetch;
  let rotations = 0;
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url) === config.GATEWAY_ORIGIN + "/v1/calorie-tracker/agent_request_access") {
      assert.match(JSON.parse(init.body).client_name, /^MR2:[a-f0-9]{10}:[a-f0-9]{64}$/);
      if (++rotations === 1) return Response.json({ error: "limited" }, { status: 429 });
      await db("revoke_access", { id: grant.id });
    }
    return send(url, init);
  });
  const renew = () => issue(origin, refresh(flow));
  const refused = await renew();
  assert.equal(refused.status, 503);
  assert.deepEqual(await refused.json(), { error: "temporarily_unavailable" });
  assert.equal(rotations, 1);
  assert.deepEqual(await (await renew()).json(), { error: "invalid_grant" });
  assert.deepEqual(await (await renew()).json(), { error: "invalid_grant" });
  assert.equal(rotations, 2);
  assert.equal((await ping(origin, flow.saved.tokens.access_token)).status, 401);
});

test("requests, codes and drafts expire, code-only clients keep the original grant deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const old = await beginRemote(t, origin);
  const stale = await beginRemote(t, origin);
  const expired = proof(stale, await stale.approve(db));
  t.mock.timers.tick(601000);
  assert.equal((await db.post("consent_decide", { ticket: old.ticket, decision: "approve_ongoing" })).status, 400);
  assert.equal((await issue(origin, expired)).status, 400);
  const flow = await beginRemote(t, origin, "none", undefined, ["authorization_code"]);
  assert.equal((await db("consent_review", { ticket: flow.ticket })).ongoing, false);
  assert.equal((await db.post("consent_decide", { ticket: flow.ticket, decision: "approve_ongoing" })).status, 400);
  const code = await flow.approve(db);
  t.mock.timers.tick(20000);
  const agent = await flow.finish(code);
  assert.equal(flow.saved.tokens.expires_in, 86400 - 20);
  assert.equal(flow.saved.tokens.refresh_token, undefined);
  const { draft_id } = await agent("preview_meal", {
    occurred_at: "2026-03-01T00:00Z",
    label: "Lunch",
    items: [{ food: "Soup", portion: "1 bowl", kcal: 20 }],
  });
  t.mock.timers.tick(301000);
  assert.match(await agent("save_meal", { draft_id, confirmed: true }, true), /expired/);
  // Neither a spent code nor a denied ticket becomes usable after pending rows disappear.
  assert.equal((await issue(origin, proof(flow, code))).status, 400);
  t.mock.timers.tick((86400 - 20 - 301 - 30) * 1000);
  const fresh = await connectRemote(t, origin, flow.saved.tokens.access_token);
  assert.equal((await fresh("connection_status")).status, "connected");
  t.mock.timers.tick(31000);
  assert.equal((await ping(origin, flow.saved.tokens.access_token)).status, 401);
});

test("declining spends the consent ticket through pruning without granting access", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const { ticket } = await beginRemote(t, origin);
  const deny = await db("consent_decide", { ticket, decision: "cancel" });
  assert.equal(new URL(deny.redirect_uri).searchParams.get("error"), "access_denied");
  const approve = () => db.post("consent_decide", { ticket, decision: "approve_ongoing" });
  assert.equal((await approve()).status, 409);
  t.mock.timers.tick(239000);
  assert.equal((await approve()).status, 409);
  t.mock.timers.tick(62000);
  assert.deepEqual((await db("grants_list")).grants, []);
  assert.equal((await approve()).status, 400);
  assert.deepEqual((await db("grants_list")).grants, []);
});

test("the SDK renews after days offline without another prompt, and old secrets stay spent", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { origin, signIn, config } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const flow = await beginRemote(t, origin);
  const code = await flow.approve(db);
  await flow.finish(code);
  const original = flow.saved.tokens;
  const prompt = flow.saved.url;
  const [before] = (await db("grants_list")).grants;
  assert.equal(before.expires_at, null);
  const agent = await connectRemote(t, origin, flow.authProvider);
  t.mock.timers.tick(25 * 3600_000);
  assert.equal((await ping(origin, original.access_token)).status, 401);
  assert.deepEqual(await agent("connection_status"), { status: "connected", timezone: "UTC", expires_at: null });
  assert.equal(flow.saved.url, prompt);
  const replacement = flow.saved.tokens;
  assert.notEqual(replacement.refresh_token, original.refresh_token);
  assert.notEqual(replacement.access_token, original.access_token);
  t.mock.timers.tick(40 * 86400_000);
  const second = await secondInstance(t, config);
  assert.equal((await second(refresh(flow, original))).status, 400);
  assert.equal((await second(proof(flow, code))).status, 400);
  assert.equal((await agent("get_day", { date: "2026-01-10" })).meals.length, 0);
  assert.notEqual(flow.saved.tokens.refresh_token, replacement.refresh_token);
  assert.equal(flow.saved.url, prompt);
  const returning = await signIn();
  assert.deepEqual((await returning("grants_list")).grants.map((g) => g.connection_id), [before.connection_id]);
  await returning("revoke_access", { id: before.id });
  assert.equal((await second(refresh(flow))).status, 400);
  assert.equal((await ping(origin, flow.saved.tokens.access_token)).status, 401);
});

test("revocation before code exchange prevents credentials being issued", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const flow = await beginRemote(t, origin);
  const fields = proof(flow, await flow.approve(db));
  const [grant] = (await db("grants_list")).grants;
  await db("revoke_access", { id: grant.id });
  assert.deepEqual(await (await issue(origin, fields)).json(), { error: "invalid_grant" });
});

test("a pending ticket issued before migration cannot request or receive a permanent grant", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { origin, signIn, config } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const flow = await beginRemote(t, origin);
  // Construct the exact previous wire format, with no duration claim, even
  // for an otherwise refresh-capable registration.
  const key = new Uint8Array(hkdfSync(
    "sha256", Buffer.from(config.SESSION_KEY, "hex"), "tracker-mcp-v1",
    JSON.stringify([origin, config.OIDC_ISSUER, config.OIDC_CLIENT_ID, config.GATEWAY_ORIGIN]), 32,
  ));
  const ticket = await new EncryptJWT({
    agentToken: randomBytes(32).toString("hex"),
    client: createHash("sha256").update(flow.saved.registration.client_id).digest("base64url"),
    client_name: "Old request",
    redirect_uri: flow.authProvider.redirectUrl,
    challenge: flow.saved.url.searchParams.get("code_challenge"),
  }).setProtectedHeader({ alg: "dir", enc: "A256GCM" })
    .setSubject("ticket").setAudience(origin + "/mcp")
    .setExpirationTime(Math.floor(Date.now() / 1000) + 240).encrypt(key);
  assert.equal((await db("consent_review", { ticket })).ongoing, false);
  assert.equal((await db.post("consent_decide", { ticket, decision: "approve_ongoing" })).status, 400);
  const { redirect_uri } = await db("consent_decide", { ticket, decision: "approve" });
  const fields = proof(flow, new URL(redirect_uri).searchParams.get("code"));
  t.mock.timers.tick(30_000);
  const tokens = await (await issue(origin, fields)).json();
  assert.equal(tokens.expires_in, 86400 - 30);
  assert.equal(tokens.refresh_token, undefined);
  assert.equal((await issue(origin, { ...refresh(flow, tokens), refresh_token: tokens.access_token })).status, 400);
  const renewed = await flow.finish(await flow.approve(db));
  assert.equal((await renewed("connection_status")).expires_at, null);
  const rows = (await db("grants_list")).grants;
  assert.equal(rows.length, 2);
  const old = rows.find((row) => row.client_name === "Old request");
  assert.equal(Date.parse(old.expires_at) - Date.parse(old.approved_at), 86400_000);
  t.mock.timers.tick((86400 - 30) * 1000);
  assert.equal((await ping(origin, tokens.access_token)).status, 401);
  assert.equal((await issue(origin, refresh(flow))).status, 200);
});

test("a gateway without ongoing grants returns only finite access, never a local renewal", async (t) => {
  const { origin, signIn } = await fixture(t, {
    gateway: (config) => createGateway({ ...config, migrated: false }),
  });
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const flow = await beginRemote(t, origin);
  const agent = await flow.finish(await flow.approve(db));
  assert.equal(flow.saved.tokens.refresh_token, undefined);
  const [grant] = (await db("grants_list")).grants;
  assert.equal(grant.client_name, "Test client");
  assert.equal((await agent("connection_status")).expires_at, grant.expires_at);
  assert.equal(Date.parse(grant.expires_at) - Date.parse(grant.approved_at), 86400_000);
  await db("revoke_access", { id: grant.id });
  assert.deepEqual(await db("grants_list"), { grants: [] });
  await assert.rejects(agent("connection_status"), { code: 401 });
});

test("ongoing approval requires the exact expiry marker and the original name", async (t) => {
  const { origin, config, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const send = globalThis.fetch;
  const mismatches = [
    { expires_at: "9999-12-31T23:59:58.000Z" },
    { client_name: "Another client" },
  ];
  t.mock.method(globalThis, "fetch", async (url, init) => {
    const reply = await send(url, init);
    if (String(url) !== config.GATEWAY_ORIGIN + "/v1/calorie-tracker/connection_request") return reply;
    return Response.json({ ...await reply.json(), ...mismatches.shift() });
  });
  for (let i = 0; i < 2; i++) {
    const { ticket } = await beginRemote(t, origin);
    const result = await db.post("consent_decide", { ticket, decision: "approve_ongoing" });
    assert.equal(result.status, 502);
    assert.deepEqual(await result.json(), { error: "unavailable" });
  }
});
