import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { get } from "node:http";
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { applyCookies, cookie } from "../helpers.mjs";

test("hosted entry directly imports Express in source and at runtime", async () => {
  for (const path of ["../../server.js", "../../src/index.ts", "../../dist/index.js"]) {
    const entry = await readFile(new URL(path, import.meta.url), "utf8");
    assert.match(entry, /^import express from ["']express["']/m);
  }
  const { default: entry } = await import("../../server.js");
  const { default: app } = await import("../../dist/index.js");
  assert.strictEqual(entry, app);
});

test("inspection sees every API route without settings, but requests fail closed", async (t) => {
  delete process.env.APP_ORIGIN;
  const { default: app } = await import("../../dist/index.js?inspection");
  // Mirror the builder's inspection of top-level Express routes before any requests.
  const routes = app.router.stack.map((layer) => layer.route).filter(Boolean);
  for (const [method, paths] of [
    ["get", ["health", "login", "callback", "session"]],
    ["post", ["logout", "browser/:name", "agent/:name"]],
  ]) {
    for (const path of paths) {
      assert.ok(routes.some((r) => r.path === "/api/" + path && r.methods[method]), path);
    }
  }
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server[Symbol.asyncDispose]());
  for (const path of ["health", "session", "login"]) {
    const response = await fetch("http://127.0.0.1:" + server.address().port + "/api/" + path);
    assert.equal(response.status, 500);
    assert.deepEqual(await response.json(), { error: "unavailable" });
  }
});

test("the built journal references static assets under public", async () => {
  const root = new URL("../../public/", import.meta.url);
  const html = await readFile(new URL("index.html", root), "utf8");
  assert.match(html, /<title>Calorie Tracker<\/title>/);
  assert.match(html, /src="\/theme\.js"/);
  assert.match(html, /src="\/assets\/[^"]+\.js"/);
  assert.match(html, /href="\/assets\/[^"]+\.css"/);
  for (const [, path] of html.matchAll(/(?:src|href)="\/([^"]+)"/g)) {
    assert.ok((await readFile(new URL(path, root))).length, path);
  }
});

async function hosted(t, issuer, refresh) {
  const origin = "https://tracker.invalid";
  const random = () => randomBytes(32).toString("hex");
  Object.assign(process.env, {
    APP_ORIGIN: origin,
    OIDC_ISSUER: issuer,
    OIDC_CLIENT_ID: "test",
    OIDC_CLIENT_AUTH: "client_secret_post",
    OIDC_CLIENT_SECRET: random(),
    SESSION_KEY: random(),
    GATEWAY_ORIGIN: "https://gateway.invalid",
    CF_ACCESS_CLIENT_ID: random(),
    CF_ACCESS_CLIENT_SECRET: random(),
    APP_KEY: random(),
  });
  const { privateKey, publicKey } = await generateKeyPair("RS256");
  let nonce, renewals = 0;
  // No request to a configured HTTPS origin leaves this process.
  t.mock.method(globalThis, "fetch", async (url, init) => {
    switch (String(url)) {
      case issuer + "/.well-known/openid-configuration":
        return Response.json({
          issuer,
          authorization_endpoint: issuer + "/authorize",
          token_endpoint: issuer + "/token",
          jwks_uri: issuer + "/keys",
          id_token_signing_alg_values_supported: ["RS256"],
        });
      case issuer + "/keys":
        return Response.json({ keys: [await exportJWK(publicKey)] });
      case issuer + "/token": {
        const form = new URLSearchParams(init.body);
        if (form.get("client_secret") !== process.env.OIDC_CLIENT_SECRET) throw Error();
        const renewing = form.get("grant_type") === "refresh_token";
        if (renewing) {
          if (!refresh || form.get("refresh_token") !== refresh) throw Error();
          renewals++;
        } else if (form.get("redirect_uri") !== origin + "/api/callback") throw Error();
        const id_token = await new SignJWT(renewing ? {} : { nonce })
          .setProtectedHeader({ alg: "RS256" })
          .setIssuer(issuer)
          .setAudience("test")
          .setSubject("alice")
          .setIssuedAt()
          .setExpirationTime(refresh ? "1h" : "2h")
          .sign(privateKey);
        return Response.json({
          id_token,
          token_type: "Bearer",
          access_token: random(),
          refresh_token: renewing ? undefined : refresh,
        });
      }
      default:
        throw Error("Unexpected outbound request");
    }
  });

  async function instance(id) {
    const { default: app } = await import("../../dist/index.js?instance=" + id + random());
    const server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    t.after(() => server[Symbol.asyncDispose]());
    return async (path, Cookie = "", Host = "tracker.invalid") => {
      const req = get({
        hostname: "127.0.0.1",
        port: server.address().port,
        path,
        headers: { Host, Cookie, "X-Forwarded-Host": "attacker.invalid" },
      });
      const [res] = await once(req, "response");
      const body = [];
      for await (const chunk of res) body.push(chunk);
      const headers = new Headers();
      for (const c of res.headers["set-cookie"] ?? []) headers.append("set-cookie", c);
      return {
        status: res.statusCode,
        headers,
        location: res.headers.location,
        body: Buffer.concat(body).toString(),
      };
    };
  }
  const first = await instance("one"),
    second = await instance("two");
  assert.equal((await first("/api/login", "", "attacker.invalid")).status, 400);
  const login = await first("/api/login");
  const client = new URL(login.location);
  const params = client.searchParams;
  assert.equal(client.origin, new URL(issuer).origin);
  assert.equal(params.get("redirect_uri"), origin + "/api/callback");
  assert.match(login.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Lax/);
  nonce = params.get("nonce");
  const result = await second(
    "/api/callback?code=synthetic&state=" + params.get("state"),
    cookie(login, "__Host-tracker-login"),
  );
  assert.equal(result.location, "/");
  const cookies = result.headers.getSetCookie().join(" ");
  assert.match(cookies, /HttpOnly; Secure; SameSite=Strict/);
  assert.doesNotMatch(cookies, /Domain=/i);
  const session = applyCookies(result);
  assert.ok(cookie(result, "__Host-tracker-session"));
  assert.match(cookies, /__Host-tracker-tokens-[0-9a-f]{32}=/);
  const info = JSON.parse((await first("/api/session", session)).body);
  assert.equal(info.authenticated, true);
  assert.ok(Date.parse(info.expires_at) <= Date.now() + 3600000);
  return { first, second, params, session, info, instance, renewals: () => renewals };
}

test("hosted entry uses the configured origin and secure cookies across instances", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { first, params, session, instance } = await hosted(t, "https://identity.invalid/tenant");
  assert.deepEqual(JSON.parse((await first("/api/health")).body), { ok: true });
  assert.equal((await first("/index.html")).status, 404);
  assert.equal(params.get("scope"), "openid");
  assert.ok(!params.has("access_type") && !params.has("prompt"));
  process.env.SESSION_KEY = randomBytes(32).toString("hex");
  const rotated = await instance("rotated");
  assert.deepEqual(JSON.parse((await rotated("/api/session", session)).body), { authenticated: false });
  t.mock.timers.tick(3600_000);
  assert.deepEqual(JSON.parse((await first("/api/session", session)).body), { authenticated: false });
});

test("Google requests offline access and retains an unrotated refresh token across instances", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const refresh = randomBytes(32).toString("hex");
  const { first, second, params, session, info, instance, renewals } = await hosted(
    t, "https://accounts.google.com", refresh,
  );
  assert.equal(params.get("scope"), "openid");
  assert.equal(params.get("access_type"), "offline");
  assert.equal(params.get("prompt"), "consent");
  assert.ok(!session.includes(refresh));
  let current = session;
  for (const server of [first, second]) {
    t.mock.timers.tick(3600_000);
    const result = await server("/api/session", current);
    const renewed = JSON.parse(result.body);
    assert.equal(renewed.csrf, info.csrf);
    assert.ok(Date.parse(renewed.expires_at) > Date.now());
    assert.match(result.headers.get("set-cookie"), /HttpOnly; Secure; SameSite=Strict/);
    assert.equal(cookie(result, "__Host-tracker-session"), undefined);
    current = applyCookies(result, current);
    assert.ok(current && !current.includes(refresh) && !result.body.includes(refresh));
  }
  process.env.OIDC_CLIENT_ID = "another-app";
  const other = await instance("other");
  assert.deepEqual(JSON.parse((await other("/api/session", current)).body), { authenticated: false });
  assert.equal(renewals(), 2);
});
