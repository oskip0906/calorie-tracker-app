import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { get } from "node:http";
import assert from "node:assert/strict";
import test from "node:test";
import { exportJWK, generateKeyPair, SignJWT } from "jose";
import { cookie } from "../helpers.mjs";

test("hosted entry uses the configured origin and secure cookies across instances", async (t) => {
  const origin = "https://tracker.invalid";
  const issuer = "https://identity.invalid/tenant";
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
  let nonce;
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
        if (
          form.get("client_secret") !== process.env.OIDC_CLIENT_SECRET ||
          form.get("redirect_uri") !== origin + "/api/callback"
        )
          throw Error();
        const id_token = await new SignJWT({ nonce })
          .setProtectedHeader({ alg: "RS256" })
          .setIssuer(issuer)
          .setAudience("test")
          .setSubject("alice")
          .setIssuedAt()
          .setExpirationTime("2h")
          .sign(privateKey);
        return Response.json({ id_token, token_type: "Bearer", access_token: random() });
      }
      default:
        throw Error("Unexpected outbound request");
    }
  });

  async function instance(id) {
    const { default: app } = await import("../../dist/index.js?instance=" + id);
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
  const session = cookie(result, "__Host-tracker-session");
  assert.ok(session);
  const info = JSON.parse((await first("/api/session", session)).body);
  assert.equal(info.authenticated, true);
  assert.ok(Date.parse(info.expires_at) <= Date.now() + 3600000);
  process.env.SESSION_KEY = random();
  const rotated = await instance("rotated");
  assert.deepEqual(JSON.parse((await rotated("/api/session", session)).body), { authenticated: false });
});
