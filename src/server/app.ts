import express, { type ErrorRequestHandler, type Express, type RequestHandler } from "express";
import { createAuth } from "./auth.js";
import type { Settings } from "./config.js";
import { createGatewayClient } from "./gateway.js";
import { inputLimit } from "../shared/http.js";

export function createApp(settings: Settings, staticRoot?: string) {
  const app = express();
  installRoutes(app, () => settings, staticRoot);
  return app;
}

function createRuntime(settings: Settings) {
  return {
    host: new URL(settings.APP_ORIGIN).host,
    gateway: createGatewayClient(settings),
    auth: createAuth(settings),
  };
}

export function installRoutes(app: Express, loadSettings: () => Settings, staticRoot?: string) {
  // Expose every route during build inspection. Validate before serving even health.
  let cached: ReturnType<typeof createRuntime> | undefined;
  const runtime = () => (cached ??= createRuntime(loadSettings()));
  app.disable("x-powered-by");
  app.disable("etag");
  app.enable("case sensitive routing");
  app.use((req, res, next) => {
    res.set({
      "Content-Security-Policy":
        "default-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'",
      "Referrer-Policy": "no-referrer",
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
    });
    if (
      req.headers.host !== runtime().host ||
      req.headers.authorization !== undefined ||
      (req.method === "POST" && !req.is("application/json"))
    ) {
      res.status(400).json({ error: "invalid" });
      return;
    }
    next();
  });
  app.get("/api/health", (_req, res) => {
    res.json({ ok: true });
  });
  app.use("/api", express.json({ limit: inputLimit, inflate: false }));
  const checkOrigin: RequestHandler = (req, res, next) => runtime().auth.checkOrigin(req, res, next);
  app.get("/api/login", checkOrigin, (req, res) => runtime().auth.login(req, res));
  app.get("/api/callback", (req, res) => runtime().auth.callback(req, res));
  app.get("/api/session", checkOrigin, (req, res) => runtime().auth.session(req, res));
  app.post("/api/logout", (req, res) => runtime().auth.logout(req, res));
  app.post("/api/browser/:name", async (req, res) => {
    const { auth, gateway } = runtime();
    const identity = await auth.authorizeBrowser(req, res);
    if (!identity) return;
    const name = req.params.name;
    let result = await gateway(name, req.body, { idToken: identity.idToken });
    if (result.status === 401) {
      const idToken = await identity.onRejection();
      if (idToken) {
        // Only repeat known reads. Leave every mutation unconfirmed for the
        // caller to reconcile, even when the session has recovered.
        if (!["profile_get", "meal_get", "history", "grants_list"].includes(name)) {
          res.status(502).json({ error: "unavailable" });
          return;
        }
        result = await gateway(name, req.body, { idToken });
      }
      if (result.status === 401) identity.clear();
    }
    res.status(result.status).json(result.body);
  });
  app.post("/api/agent/:name", async (req, res) => {
    const agentToken = req.get("X-Agent-Token") ?? "";
    if (
      req.headers.origin ||
      req.headers.cookie ||
      req.get("Sec-Fetch-Site") ||
      !/^[a-f0-9]{64}$/.test(agentToken)
    ) {
      res.status(401).json({ error: "unauthorized" });
      return;
    }
    const result = await runtime().gateway(req.params.name, req.body, { agentToken });
    res.status(result.status).json(result.body);
  });
  if (staticRoot) app.use(express.static(staticRoot));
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
