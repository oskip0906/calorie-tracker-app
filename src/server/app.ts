import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import { friends } from "../shared/friends.js";
import { createFriends } from "./friends.js";
import { createAuth } from "./auth.js";
import type { Settings } from "./config.js";
import { createGatewayClient } from "./gateway.js";
import { journalAdapter } from "./journal.js";
import { createOAuth } from "./oauth.js";
import { createMealServer } from "../mcp/main.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { inputLimit } from "../shared/http.js";

export function createApp(settings: Settings, staticRoot?: string) {
  const app = express();
  installRoutes(app, () => settings, staticRoot);
  return app;
}

function createRuntime(settings: Settings) {
  const gateway = createGatewayClient(settings);
  return {
    host: new URL(settings.APP_ORIGIN).host,
    gateway,
    social: createFriends(settings, gateway),
    oauth: createOAuth(settings, journalAdapter(gateway)),
    auth: createAuth(settings),
  };
}

export function installRoutes(app: Express, loadSettings: () => Settings, staticRoot?: string) {
  // Unknown routes can return 404 before the hosted environment is configured.
  let cached: ReturnType<typeof createRuntime> | undefined;
  const runtime = () => (cached ??= createRuntime(loadSettings()));
  app.disable("x-powered-by");
  app.disable("etag");
  app.enable("case sensitive routing");
  app.use((_req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    next();
  });
  const checkRequest: RequestHandler = (req, res, next) => {
    if (
      req.headers.host !== runtime().host ||
      req.headers.authorization !== undefined ||
      (req.method === "POST" && !req.is("application/json"))
    ) {
      res.status(400).json({ error: "invalid" });
      return;
    }
    next();
  };
  app.get("/api/health", checkRequest, (_req, res) => {
    res.json({ ok: true });
  });
  const parseJson = express.json({ limit: inputLimit, inflate: false });
  const checkOrigin: RequestHandler = (req, res, next) => runtime().auth.checkOrigin(req, res, next);
  app.get("/api/login", checkRequest, parseJson, checkOrigin, (req, res) => runtime().auth.login(req, res));
  app.get("/api/callback", checkRequest, parseJson, (req, res) => runtime().auth.callback(req, res));
  app.get("/api/session", checkRequest, parseJson, checkOrigin, (req, res) =>
    runtime().auth.session(req, res),
  );
  app.post("/api/logout", checkRequest, parseJson, (req, res) => runtime().auth.logout(req, res));
  app.route("/api/browser/:name").post(checkRequest, parseJson, async (req, res) => {
    const { auth, oauth, social } = runtime();
    const identity = await auth.authorizeBrowser(req, res);
    if (!identity) return;
    const name = req.params.name;
    const call = (token: string) =>
      Object.hasOwn(friends, name)
        ? social(name, req.body, token, req.socket.remoteAddress ?? "", identity.sessionId, identity.subject)
        : oauth.browserCall(name, req.body, token);
    let result = await call(identity.idToken);
    if (result.status === 401) {
      const idToken = await identity.onRejection();
      if (idToken) {
        // Only repeat known reads. Leave every mutation unconfirmed for the
        // caller to reconcile, even when the session has recovered.
        if (
          ![
            "profile_get",
            "meal_get",
            "goal_get",
            "history",
            "grants_list",
            "friends_list",
            "friend_preview",
            "friend_history",
          ].includes(name)
        ) {
          res.status(502).json({ error: "unavailable" });
          return;
        }
        result = await call(idToken);
      }
      if (result.status === 401) identity.clear();
    }
    res.status(result.status).json(result.body);
  });
  app.get(
    ["/.well-known/oauth-protected-resource", "/.well-known/oauth-protected-resource/mcp"],
    checkRequest,
    (_req, res) => {
      res.set("Access-Control-Allow-Origin", "*").json(runtime().oauth.protectedResource);
    },
  );
  app.get("/.well-known/oauth-authorization-server", checkRequest, (_req, res) => {
    res.set("Access-Control-Allow-Origin", "*").json(runtime().oauth.issuer);
  });
  // A remote navigation can start consent. Only the same-origin, signed-in
  // browser API above can actually make a decision.
  app.get("/oauth/authorize", checkRequest, (req, res) => runtime().oauth.authorize(req, res));
  const protocol: RequestHandler = (req, res, next) => {
    if (
      req.headers.host !== runtime().host ||
      req.get("X-Agent-Token") !== undefined ||
      req.headers.cookie !== undefined ||
      req.get("X-CSRF-Token") !== undefined
    ) {
      res.status(400).json({ error: "invalid_request" });
      return;
    }
    if (req.headers.origin !== undefined && req.headers.origin !== runtime().oauth.origin) {
      res.status(403).json({ error: "forbidden" });
      return;
    }
    next();
  };
  app.post(
    "/oauth/register",
    checkRequest,
    protocol,
    express.json({ limit: 16384, inflate: false }),
    (req, res) => runtime().oauth.register(req, res),
  );
  app.post(
    "/oauth/token",
    protocol,
    express.urlencoded({ extended: false, parameterLimit: 24, limit: 16384, inflate: false }),
    (req, res) => runtime().oauth.token(req, res),
  );
  app.all("/mcp", protocol, parseJson, async (req, res) => {
    const { gateway, oauth } = runtime();
    const grant = await oauth.bearer(req, res);
    if (!grant) return;
    if (req.method !== "POST") {
      res.set("Allow", "POST").status(405).end();
      return;
    }
    if (!req.is("application/json") || !req.body || Array.isArray(req.body)) {
      res.status(400).json({ jsonrpc: "2.0", id: null, error: { code: -32600, message: "Invalid request" } });
      return;
    }
    const server = createMealServer(gateway, grant.agentToken, grant.status);
    const transport = new StreamableHTTPServerTransport({ enableJsonResponse: true });
    res.once("close", () => void server.close());
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  });
  if (staticRoot) app.use(checkRequest, express.static(staticRoot));
  app.use((_req, res) => {
    res.status(404).json({ error: "not_found" });
  });
  const fail: ErrorRequestHandler = (error, _req, res, _next) => {
    if (error.status === 413) res.status(413).json({ error: "too_large" });
    else if (error.status >= 400 && error.status < 500) res.status(400).json({ error: "invalid" });
    else res.status(500).json({ error: "unavailable" });
  };
  app.use(fail);
}
