import { randomBytes, timingSafeEqual } from "node:crypto";
import type { NextFunction, Request, Response } from "express";
import { EncryptJWT, jwtDecrypt } from "jose";
import * as oidc from "openid-client";
import type { Settings } from "./config.js";

const now = () => Math.floor(Date.now() / 1000);
const renewalLifetime = 30 * 86400;
type Login = { verifier: string; state: string; nonce: string };
type Binding = { sid: string };
type Session = Binding & {
  exp: number;
  token: string;
  tokenExpires: number;
  renewAt: number;
  refresh: string | undefined;
  subject: string;
  nonce: string;
  csrf: string;
};
type Tokens = oidc.TokenEndpointResponse & oidc.TokenEndpointResponseHelpers;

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

export function createAuth(settings: Settings) {
  const origin = settings.APP_ORIGIN;
  const callback = origin + "/api/callback";
  const secure = origin.startsWith("https:");
  const prefix = (secure ? "__Host-" : "") + "tracker-";
  const key = Buffer.from(settings.SESSION_KEY, "hex");
  const context = JSON.stringify([origin, settings.OIDC_ISSUER, settings.OIDC_CLIENT_ID]);

  // Stateless encrypted cookies work across instances. Keep the login transaction
  // separate so only it needs to travel on a cross-site callback.
  function cookie<T extends Login | Binding>(purpose: string, sameSite: "strict" | "lax") {
    const name = prefix + purpose;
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
  // Only sign-in establishes the active login. A late refresh can update its
  // own tokens, but cannot recreate this binding or overwrite another login.
  const binding = cookie<Binding>("session", "strict");
  const credentials = (sid: string) => cookie<Session>("tokens-" + sid, "strict");
  async function readSession(req: Request, cleanup?: Response) {
    const active = await binding.get(req);
    if (cleanup) {
      // Strict cookies may be absent on the cross-site sign-in callback.
      // Discard leftover credentials when the app checks access on return.
      const start = prefix + "tokens-";
      for (const pair of req.headers.cookie?.split(/;\s*/) ?? []) {
        if (!pair.startsWith(start)) continue;
        const sid = pair.slice(start.length, pair.indexOf("="));
        if (sid !== active?.sid && /^[0-9a-f]{32}$/.test(sid)) credentials(sid).clear(cleanup);
      }
    }
    if (active?.sid) return credentials(active.sid).get(req);
  }

  let discovery: Promise<oidc.Configuration> | undefined;
  function provider() {
    return (discovery ??= discover(settings).catch((error) => {
      discovery = undefined;
      throw error;
    }));
  }

  // Both grants use the same discovery metadata, signature checks and audience.
  // A refresh may omit the original nonce, but cannot change the signed-in user.
  function identity(tokens: Tokens, nonce: string, previous?: Session): Session {
    const claims = tokens.claims();
    const time = now();
    if (
      !tokens.id_token ||
      !claims?.sub ||
      claims.iss !== settings.OIDC_ISSUER ||
      (Array.isArray(claims.aud) && claims.aud.some((aud) => aud !== settings.OIDC_CLIENT_ID)) ||
      claims.exp <= time ||
      claims.iat > time + 60 ||
      (claims.azp !== undefined && claims.azp !== settings.OIDC_CLIENT_ID) ||
      (claims.nonce !== undefined && claims.nonce !== nonce) ||
      (previous && claims.sub !== previous.subject)
    )
      throw Error();
    const refresh = tokens.refresh_token ?? previous?.refresh;
    const exp = previous?.exp ?? (refresh ? time + renewalLifetime : Math.min(claims.exp, time + 3600));
    const tokenExpires = Math.min(claims.exp, exp);
    return {
      sid: previous?.sid ?? randomBytes(16).toString("hex"),
      exp,
      token: tokens.id_token,
      tokenExpires,
      // Don't immediately refresh a newly issued, short-lived token.
      renewAt: tokenExpires - Math.min(30, Math.floor((tokenExpires - time) / 10)),
      refresh,
      subject: claims.sub,
      nonce,
      csrf: previous?.csrf ?? randomBytes(32).toString("hex"),
    };
  }

  function save(res: Response, current: Session) {
    return credentials(current.sid).set(res, current, current.exp);
  }

  // Share only an in-flight exchange for this login. Each caller still checks
  // its own CSRF proof and dispatches its own operation at most once.
  const renewing = new Map<string, Promise<Session>>();
  async function fresh(res: Response, current: Session, rejected = false) {
    const refresh = current.refresh;
    if (!refresh) return !rejected && current.tokenExpires > now() ? current : undefined;
    if (!rejected && current.renewAt > now()) return current;
    try {
      let pending = renewing.get(current.csrf);
      if (!pending) {
        pending = provider()
          .then((config) => oidc.refreshTokenGrant(config, refresh))
          .then((tokens) => identity(tokens, current.nonce, current))
          .finally(() => renewing.delete(current.csrf));
        renewing.set(current.csrf, pending);
      }
      const next = await pending;
      await save(res, next);
      return next;
    } catch {
      credentials(current.sid).clear(res);
      return;
    }
  }

  function checkOrigin(req: Request, res: Response, next: NextFunction) {
    if (
      req.get("X-Agent-Token") !== undefined ||
      req.get("X-Server-Key") !== undefined ||
      (req.headers.origin && req.headers.origin !== origin) ||
      !["same-origin", "none"].includes(req.get("Sec-Fetch-Site") ?? "none")
    ) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  }

  async function login(req: Request, res: Response) {
    try {
      const config = await provider();
      const verifier = oidc.randomPKCECodeVerifier();
      const state = oidc.randomState();
      const nonce = oidc.randomNonce();
      const google = settings.OIDC_ISSUER === "https://accounts.google.com";
      const offline = !google && config.serverMetadata().scopes_supported?.includes("offline_access");
      const url = oidc.buildAuthorizationUrl(config, {
        redirect_uri: callback,
        response_type: "code",
        scope: offline ? "openid offline_access" : "openid",
        ...(google ? { access_type: "offline" } : {}),
        ...(google || offline ? { prompt: "consent" } : {}),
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
  }

  async function handleCallback(req: Request, res: Response) {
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
      const current = identity(tokens, login.nonce);
      await save(res, current);
      await binding.set(res, { sid: current.sid }, current.exp);
      res.redirect(303, "/");
    } catch {
      res.redirect(303, "/?signin=failed");
    }
  }

  async function session(req: Request, res: Response) {
    const stored = await readSession(req, res);
    const current = stored && (await fresh(res, stored));
    res.json(
      current
        ? {
            authenticated: true,
            ...(settings.FRIENDS_MODE === "on" || settings.FRIENDS_MODE === "revoke"
              ? { friends: settings.FRIENDS_MODE }
              : {}),
            csrf: current.csrf,
            expires_at: new Date(current.tokenExpires * 1000).toISOString(),
          }
        : { authenticated: false },
    );
  }

  async function authenticate(req: Request, res: Response) {
    const current = await readSession(req);
    if (!current) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const csrf = req.get("X-CSRF-Token") ?? "";
    if (
      req.headers.origin !== origin ||
      req.get("X-Agent-Token") !== undefined ||
      req.get("X-Server-Key") !== undefined ||
      !/^[a-f0-9]{64}$/.test(csrf) ||
      !timingSafeEqual(Buffer.from(csrf), Buffer.from(current.csrf))
    ) {
      res.status(403).json({ error: "csrf" });
      return;
    }
    return current;
  }

  async function logout(req: Request, res: Response) {
    // Sign-out must always work, even when the provider is unavailable.
    const current = await authenticate(req, res);
    if (!current) return;
    if (!req.body || Array.isArray(req.body) || Object.keys(req.body).length) {
      res.status(400).json({ error: "invalid" });
      return;
    }
    binding.clear(res);
    credentials(current.sid).clear(res);
    transaction.clear(res);
    res.json({ ok: true });
  }

  async function authorizeBrowser(req: Request, res: Response) {
    const stored = await authenticate(req, res);
    if (!stored) return;
    const current = await fresh(res, stored);
    if (!current) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    return {
      idToken: current.token,
      sessionId: current.sid,
      // The gateway may observe expiry first. Never exchange twice in one request.
      async onRejection() {
        if (current !== stored || !current.refresh) return;
        return (await fresh(res, current, true))?.token;
      },
      clear() {
        // A rejected browser request must not also send a renewed credential.
        res.removeHeader("Set-Cookie");
        credentials(current.sid).clear(res);
      },
    };
  }

  return { checkOrigin, login, callback: handleCallback, session, logout, authorizeBrowser };
}
