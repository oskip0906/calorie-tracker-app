// Loopback-only OIDC provider for the demo and tests. Nothing survives a restart.
import { createHash, randomBytes } from "node:crypto";
import express from "express";
import { exportJWK, generateKeyPair, jwtVerify, SignJWT } from "jose";

const random = () => randomBytes(32).toString("base64url");
const invalid = (res) => res.status(400).json({ error: "invalid_request" });

export async function createIssuer(config, alterClaims = (claims) => claims) {
  const { OIDC_ISSUER: issuer, OIDC_CLIENT_ID: client, OIDC_CLIENT_SECRET: secret } = config;
  const callback = config.APP_ORIGIN + "/api/callback";
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const key = { ...(await exportJWK(publicKey)), kid: "demo", alg: "RS256", use: "sig" };
  const pending = new Map();
  const grants = new Map();
  const app = express();
  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set({
      "Cache-Control": "no-store",
      "Referrer-Policy": "same-origin",
      "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
    });
    if (req.headers.host !== new URL(issuer).host) return invalid(res);
    for (const [id, entry] of pending) if (entry.until <= Date.now()) pending.delete(id);
    for (const [id, entry] of grants) if (entry.until <= Date.now()) grants.delete(id);
    next();
  });
  app.get("/.well-known/openid-configuration", (_req, res) => {
    res.json({
      issuer,
      authorization_endpoint: issuer + "/authorize",
      token_endpoint: issuer + "/token",
      jwks_uri: issuer + "/jwks",
      response_types_supported: ["code"],
      scopes_supported: ["openid", "offline_access"],
      grant_types_supported: ["authorization_code", "refresh_token"],
      subject_types_supported: ["public"],
      id_token_signing_alg_values_supported: ["RS256"],
      token_endpoint_auth_methods_supported: ["client_secret_basic"],
      code_challenge_methods_supported: ["S256"],
    });
  });
  app.get("/jwks", (_req, res) => res.json({ keys: [key] }));
  app.get("/authorize", (req, res) => {
    const {
      state,
      nonce,
      code_challenge: challenge,
      code_challenge_method: method,
      scope,
      client_id,
      redirect_uri,
      response_type,
    } = req.query;
    if (
      client_id !== client ||
      redirect_uri !== callback ||
      scope !== "openid offline_access" ||
      req.query.prompt !== "consent" ||
      response_type !== "code" ||
      method !== "S256" ||
      ![state, nonce, challenge].every((s) => typeof s === "string" && /^[\w-]{43}$/.test(s))
    )
      return invalid(res);
    if (pending.size >= 100) return res.sendStatus(429);
    const request = random();
    pending.set(request, { nonce, challenge, state, until: Date.now() + 300000 });
    res
      .type("html")
      .send(
        '<!doctype html><html lang="en"><meta name="viewport" content="width=device-width,initial-scale=1">' +
          "<title>Local sign-in</title><h1>Local sign-in</h1>" +
          "<p>Choose a test account. Use made-up meals only. This demo clears data on restart.</p>" +
          '<form action="/authorize" method="post"><input type="hidden" name="request" value="' +
          request +
          '">' +
          '<button name="account" value="alice">Sign in as Alice</button> ' +
          '<button name="account" value="bob">Sign in as Bob</button></form></html>',
      );
  });
  app.use(express.urlencoded({ extended: false, limit: 4096 }));
  app.post("/authorize", (req, res) => {
    const { request, account } = req.body;
    const login = pending.get(request);
    if (req.headers.origin !== issuer || !login || login.account || !["alice", "bob"].includes(account))
      return invalid(res);
    pending.delete(request);
    const code = random();
    pending.set(code, { ...login, account, until: Date.now() + 60000 });
    res.redirect(303, callback + "?" + new URLSearchParams({ state: login.state, code }));
  });
  app.post("/token", async (req, res) => {
    if (req.headers.authorization !== "Basic " + Buffer.from(client + ":" + secret).toString("base64"))
      return invalid(res);
    const { code, code_verifier: verifier, redirect_uri, grant_type, refresh_token } = req.body;
    let account, nonce;
    if (grant_type === "authorization_code") {
      const login = pending.get(code);
      pending.delete(code);
      if (
        !login?.account ||
        redirect_uri !== callback ||
        typeof verifier !== "string" ||
        createHash("sha256").update(verifier).digest("base64url") !== login.challenge
      )
        return invalid(res);
      account = login.account;
      nonce = login.nonce;
    } else if (grant_type === "refresh_token") {
      const grant = grants.get(refresh_token);
      if (!grant) return res.status(400).json({ error: "invalid_grant" });
      grants.delete(refresh_token);
      account = grant.account;
    } else return invalid(res);
    if (grants.size >= 1000) return res.sendStatus(429);
    const refresh = random();
    grants.set(refresh, { account, until: Date.now() + 30 * 86400000 });
    const iat = Math.floor(Date.now() / 1000);
    const claims = alterClaims({
      iss: issuer,
      aud: client,
      sub: account,
      nonce,
      iat,
      exp: iat + 3600,
    });
    const id_token = await new SignJWT(claims)
      .setProtectedHeader({ alg: "RS256", kid: key.kid })
      .sign(privateKey);
    res.json({ token_type: "Bearer", access_token: random(), expires_in: 3600, id_token, refresh_token: refresh });
  });
  app.use((_error, _req, res, _next) => invalid(res));

  async function verifyIdentity(token) {
    const { payload } = await jwtVerify(token, publicKey, {
      issuer,
      audience: client,
      algorithms: ["RS256"],
      requiredClaims: ["exp", "sub"],
    });
    if (!["alice", "bob"].includes(payload.sub)) throw Error();
    return { iss: payload.iss, sub: payload.sub };
  }
  return { app, verifyIdentity };
}
