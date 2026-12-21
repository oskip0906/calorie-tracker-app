import express from "express";
import { fileURLToPath } from "node:url";
import { config } from "../shared/local.js";

export const app = express();
const settings = config();
app.disable("x-powered-by");
app.use((_req, res, next) => {
  res.set({
    "Content-Security-Policy": `default-src 'self'; connect-src 'self' ${settings.url}; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`,
    "Referrer-Policy": "no-referrer",
    "X-Content-Type-Options": "nosniff",
    "Cache-Control": "no-store",
  });
  next();
});
app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});
app.get("/api/config", (_req, res) => {
  res.json(settings);
});
app.use(express.static(fileURLToPath(new URL("../web/", import.meta.url))));
app.use((_req, res) => {
  res.status(404).json({ error: "not_found" });
});
