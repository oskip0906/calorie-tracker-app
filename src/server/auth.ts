import { randomBytes, timingSafeEqual } from "node:crypto";
import type { Express, Request, Response } from "express";
import { EncryptJWT, jwtDecrypt } from "jose";
import * as oidc from "openid-client";
import type { Settings } from "./config.js";

const now = () => Math.floor(Date.now() / 1000);
type Login = { verifier: string; state: string; nonce: string };
type Session = { token: string; csrf: string; exp: number };

async function discover(settings: Settings) {
  const { OIDC_CLIENT_ID: id, OIDC_CLIENT_SECRET: secret, OIDC_CLIENT_AUTH: method } = settings;
  const issuer = new URL(settings.OIDC_ISSUER);
  const local = issuer.protocol === "http:";
  const auth =
    method === "none"
      ? oidc.None()
      : method === "client_secret_post"
        ? oidc.ClientSecretPost(secret)
        : oidc.ClientSecretBasic(secret);
  const provider = await oidc.discovery(issuer, id, undefined, auth, {
    timeout: 8,
    execute: local
      ? [oidc.allowInsecureRequests, oidc.enableNonRepudiationChecks]
      : [oidc.enableNonRepudiationChecks],
  });
  const metadata = provider.serverMetadata();
  if (metadata.issuer !== settings.OIDC_ISSUER) throw Error();
  for (const endpoint of [metadata.authorization_endpoint, metadata.token_endpoint, metadata.jwks_uri]) {
    if (!endpoint) throw Error();
    const url = new URL(endpoint);
    if (
      url.username ||
      url.password ||
      url.hash ||
      (local ? url.origin !== issuer.origin : url.protocol !== "https:")
    )
      throw Error();
  }
  return provider;
}

export function installAuth(app: Express, settings: Settings) {
  const origin = settings.APP_ORIGIN;
  const callback = origin + "/api/callback";
  const secure = origin.startsWith("https:");
  const key = Buffer.from(settings.SESSION_KEY, "hex");
  const context = JSON.stringify([origin, settings.OIDC_ISSUER, settings.OIDC_CLIENT_ID]);

  // Stateless encrypted cookies work across instances. Keep the login transaction
  // separate so only it needs to travel on a cross-site callback.
  function cookie<T extends Login | Session>(purpose: string, sameSite: "strict" | "lax") {
    const name = (secure ? "__Host-" : "") + "tracker-" + purpose;
    const options = { httpOnly: true, secure, sameSite, path: "/" };
    return {
      async set(res: Response, data: T, exp: number) {
        const encrypted = await new EncryptJWT({ ...data })
          .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
          .setAudience(context)
          .setSubject(purpose)
          .setExpirationTime(exp)
          .encrypt(key);
        if (encrypted.length > 3900 || exp <= now()) throw Error();
        res.cookie(name, encrypted, { ...options, expires: new Date(exp * 1000) });
      },
      async get(req: Request) {
        const matches = req.headers.cookie?.split(/;\s*/).filter((s) => s.startsWith(name + "="));
        if (matches?.length !== 1) return;
        try {
          const { payload } = await jwtDecrypt<T>(matches[0]!.slice(name.length + 1), key, {
            audience: context,
            subject: purpose,
            requiredClaims: ["exp"],
            keyManagementAlgorithms: ["dir"],
            contentEncryptionAlgorithms: ["A256GCM"],
          });
          return payload;
        } catch {
          return;
        }
      },
      clear(res: Response) {
        res.clearCookie(name, options);
      },
    };
  }
  const transaction = cookie<Login>("login", "lax");
  const session = cookie<Session>("session", "strict");
  let discovery: Promise<oidc.Configuration> | undefined;
  function provider() {
    return (discovery ??= discover(settings).catch((error) => {
      discovery = undefined;
      throw error;
    }));
  }

  app.get("/api/login", async (req, res) => {
    if (
      (req.headers.origin && req.headers.origin !== origin) ||
      !["same-origin", "none"].includes(req.get("Sec-Fetch-Site") ?? "none")
    ) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    try {
      const config = await provider();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: callback,
        response_type: "code",
        scope: "openid",
        state,
        nonce,
        code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
        code_challenge_method: "S256",
      });
      await transaction.set(res, { verifier, state, nonce }, now() + 300);
      res.redirect(303, url.href);
    } catch {
      res.redirect(303, "/?signin=failed");
    }
  });

  app.get("/api/callback", async (req, res) => {
    const login = await transaction.get(req);
    transaction.clear(res);
    try {
      if (!login) throw Error();
      // Never derive a redirect URI or issuer from request or proxy headers.
      const url = new URL(callback);
      url.search = new URL(req.originalUrl, origin).search;
      const tokens = await oidc.authorizationCodeGrant(await provider(), url, {
        expectedState: login.state,
        expectedNonce: login.nonce,
        pkceCodeVerifier: login.verifier,
        idTokenExpected: true,
      });
      const claims = tokens.claims();
      if (
        !tokens.id_token ||
        !claims?.sub ||
        claims.iss !== settings.OIDC_ISSUER ||
        claims.iat > now() + 60 ||
        (claims.azp !== undefined && claims.azp !== settings.OIDC_CLIENT_ID)
      )
        throw Error();
      const exp = Math.min(claims.exp, now() + 3600);
      const csrf = randomBytes(32).toString("hex");
      await session.set(res, { token: tokens.id_token, csrf, exp }, exp);
      res.redirect(303, "/");
    } catch {
      res.redirect(303, "/?signin=failed");
    }
  });

  app.get("/api/session", async (req, res) => {
    const current = await session.get(req);
    res.json(
      current
        ? {
            authenticated: true,
            csrf: current.csrf,
            expires_at: new Date(current.exp * 1000).toISOString(),
          }
        : { authenticated: false },
    );
  });

  app.use(["/api/browser", "/api/logout"], async (req, res, next) => {
    const current = await session.get(req);
    if (!current) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const csrf = req.get("X-CSRF-Token") ?? "";
    if (
      req.headers.origin !== origin ||
      req.get("X-Agent-Token") ||
      !/^[a-f0-9]{64}$/.test(csrf) ||
      !timingSafeEqual(Buffer.from(csrf), Buffer.from(current.csrf))
    ) {
      res.status(403).json({ error: "csrf" });
      return;
    }
    res.locals.idToken = current.token;
    next();
  });

  app.post("/api/logout", (req, res) => {
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length) {
      res.status(400).json({ error: "invalid" });
      return;
    }
    session.clear(res);
    transaction.clear(res);
    res.json({ ok: true });
  });
}
