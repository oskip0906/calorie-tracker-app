import assert from "node:assert/strict";
import { once } from "node:events";
import { request } from "node:http";
import test from "node:test";
import { createApp } from "../../dist/server/app.js";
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
  assert.deepEqual(issuer.grant_types_supported, ["authorization_code"]);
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
  const decision = { ticket: flow.ticket, decision: "approve" };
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
  assert.deepEqual(Object.keys(tokens).sort(), ["access_token", "expires_in", "scope", "token_type"]);
  assert.equal((await second(fields)).status, 400);
  for (const value of [code, flow.ticket, fields.client_id]) {
    assert.equal((await ping(origin, value)).status, 401);
  }
  assert.equal((await ping(origin, tokens.access_token)).status, 200);
  assert.deepEqual(flow.saved.registration.grant_types, ["authorization_code"]);
  const refused = await second({
    grant_type: "refresh_token",
    client_id: fields.client_id,
    refresh_token: tokens.access_token,
  });
  assert.equal(refused.status, 400);
  assert.deepEqual(await refused.json(), { error: "unsupported_grant_type" });
  const [grant] = (await db("grants_list")).grants;
  await db("revoke_access", { id: grant.id });
  assert.equal((await ping(origin, tokens.access_token)).status, 401);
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
  }
});

test("requests, codes and drafts expire, access lasts only to the original grant deadline", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const old = await beginRemote(t, origin);
  const stale = await beginRemote(t, origin);
  const expired = proof(stale, await stale.approve(db));
  t.mock.timers.tick(601000);
  assert.equal((await db.post("consent_decide", { ticket: old.ticket, decision: "approve" })).status, 400);
  assert.equal((await issue(origin, expired)).status, 400);
  const flow = await beginRemote(t, origin);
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
  const approve = () => db.post("consent_decide", { ticket, decision: "approve" });
  assert.equal((await approve()).status, 409);
  t.mock.timers.tick(239000);
  assert.equal((await approve()).status, 409);
  t.mock.timers.tick(62000);
  assert.deepEqual((await db("grants_list")).grants, []);
  assert.equal((await approve()).status, 400);
  assert.deepEqual((await db("grants_list")).grants, []);
});
