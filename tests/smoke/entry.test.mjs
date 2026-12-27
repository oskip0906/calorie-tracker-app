import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readdir, readFile } from "node:fs/promises";
import { get, request } from "node:http";
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { applyCookies, cookie } from "../helpers.mjs";

const root = new URL("../../", import.meta.url);
const config = JSON.parse(await readFile(new URL("vercel.json", root), "utf8"));

test("Vercel serves public and rewrites only API and MCP protocol requests to the compiled Express listener", async () => {
  assert.equal(config.framework, null);
  assert.equal(config.buildCommand, "npm run build");
  assert.equal(config.outputDirectory, "public");
  assert.deepEqual(config.rewrites, [
    "/api/(.*)", "/mcp", "/oauth/register", "/oauth/authorize", "/oauth/token",
    "/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp",
    "/.well-known/oauth-authorization-server",
  ].map(source => ({ source, destination: "/api/index" })));
  assert.equal(config.headers[0].source, "/(.*)");
  assert.deepEqual(config.headers[0].headers.map(({ key }) => key).sort(), [
    "Cache-Control", "Content-Security-Policy", "Referrer-Policy", "X-Content-Type-Options",
  ]);
  assert.deepEqual(await readdir(new URL("api/", root)), ["index.js"]);
  const { default: entry } = await import("../../api/index.js");
  const { default: app } = await import("../../dist/index.js");
  assert.strictEqual(entry, app);
});

test("without settings known routes fail closed and unknown API paths return JSON 404", async (t) => {
  delete process.env.APP_ORIGIN;
  const { default: app } = await import("../../api/index.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server[Symbol.asyncDispose]());
  const base = "http://127.0.0.1:" + server.address().port + "/api/";
  const post = { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" };
  for (const [options, paths] of [
    [undefined, ["health", "login", "callback?code=test&state=test", "session"]],
    [post, ["logout", "browser/profile_get"]],
  ]) {
    for (const path of paths) {
      const response = await fetch(base + path, options);
      assert.equal(response.status, 500, path);
      assert.deepEqual(await response.json(), { error: "unavailable" });
    }
    const missing = await fetch(base + "no-such-route", options);
    assert.equal(missing.status, 404);
    assert.deepEqual(await missing.json(), { error: "not_found" });
    for (const { key, value } of config.headers[0].headers) assert.equal(missing.headers.get(key), value);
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

test("bookmarks and home screen shortcuts use the same app name", async () => {
  for (const page of ["index.html", "privacy.html"]) {
    const html = await readFile(new URL("public/" + page, root), "utf8");
    assert.match(html, /<title>Calorie Tracker<\/title>/);
    assert.match(html, /name="application-name" content="Calorie Tracker"/);
    assert.match(html, /name="apple-mobile-web-app-title" content="Calorie Tracker"/);
    assert.match(html, /rel="manifest" href="\/app\.webmanifest"/);
  }
  const manifest = JSON.parse(await readFile(new URL("public/app.webmanifest", root), "utf8"));
  assert.equal(manifest.name, "Calorie Tracker");
  assert.equal(manifest.short_name, "Calorie Tracker");
  assert.equal(manifest.start_url, "/");
});

test("the built privacy notice shares the journal stylesheet and only loads the theme script", async () => {
  const home = await readFile(new URL("public/index.html", root), "utf8");
  const privacy = await readFile(new URL("public/privacy.html", root), "utf8");
  const stylesheet = home.match(/href="\/assets\/[^"]+\.css"/)[0];
  assert.ok(privacy.includes(stylesheet));
  assert.deepEqual(privacy.match(/<script\b[^>]*>/g), ['<script src="/theme.js">']);
  assert.match(privacy, /<h1[^>]*>Privacy in Calorie Tracker<\/h1>/);
  assert.match(privacy.replace(/\s+/g, " "), /Agents you approve can read your goal and daily progress/);
  assert.match(privacy, /<strong>Clear goal<\/strong>/);
  assert.match(privacy, /<code>openid<\/code>/);
  assert.match(privacy, /access renews automatically until you revoke it/);
  assert.match(privacy, /time-limited approvals keep their original end dates/);
  assert.match(privacy, /stops renewal and removes the agent from the list/);
  assert.match(privacy, /a record of the save remains without the meal details/);
  assert.match(privacy, /href="\/">Back to Calorie Tracker<\/a>/);
});

const origin = "https://tracker.invalid";
const random = () => randomBytes(32).toString("hex");

function configure(issuer) {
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
}

test("the function passes protocol paths and JSON bodies through Express", async (t) => {
  configure("https://identity.invalid");
  const { default: app } = await import("../../api/index.js");
  const server = app.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => server[Symbol.asyncDispose]());
  const payload = { client_name: "Test client", redirect_uris: ["https://agent.invalid/callback"] };
  const gateway = t.mock.method(globalThis, "fetch", async () => Response.json({ error: "limited" }, { status: 429 }));
  const req = request({
    hostname: "127.0.0.1",
    port: server.address().port,
    method: "POST",
    path: "/oauth/register",
    headers: { Host: "tracker.invalid", "Content-Type": "application/json" },
  });
  req.end(JSON.stringify(payload));
  const [res] = await once(req, "response");
  const chunks = [];
  for await (const part of res) chunks.push(part);
  assert.equal(res.statusCode, 201);
  const registered = JSON.parse(Buffer.concat(chunks));
  assert.equal(registered.client_name, payload.client_name);
  assert.deepEqual(registered.redirect_uris, payload.redirect_uris);
  assert.equal(gateway.mock.callCount(), 0);
});

async function hosted(t, issuer, refresh) {
  configure(issuer);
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
