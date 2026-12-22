import { randomBytes } from "node:crypto";
import { createServer } from "node:http";
import { once } from "node:events";
import { fileURLToPath } from "node:url";
import { createApp } from "../dist/server/app.js";
import { settings } from "../dist/server/config.js";
import { createGateway } from "./gateway.mjs";
import { createIssuer } from "./issuer.mjs";

const random = () => randomBytes(32).toString("hex");

// Bind each listener before building the configuration so tests can run on
// independent ephemeral ports. No .env or inherited provider settings are used.
export async function startDemo({ port = 0, alterClaims, gateway = createGateway } = {}) {
  const servers = [];
  async function bind(port = 0) {
    const server = createServer();
    server.listen(port, "127.0.0.1");
    await once(server, "listening");
    servers.push(server);
    return { server, origin: "http://127.0.0.1:" + server.address().port };
  }
  const close = () => Promise.all(servers.map((s) => s[Symbol.asyncDispose]()));
  try {
    const site = await bind(port);
    const provider = await bind();
    const hub = await bind();
    const config = settings(
      {
        APP_ORIGIN: site.origin,
        OIDC_ISSUER: provider.origin,
        OIDC_CLIENT_ID: "localtracker",
        OIDC_CLIENT_SECRET: random(),
        SESSION_KEY: random(),
        GATEWAY_ORIGIN: hub.origin,
        CF_ACCESS_CLIENT_ID: random(),
        CF_ACCESS_CLIENT_SECRET: random(),
        APP_KEY: random(),
      },
      true,
    );
    const { app, verifyIdentity } = await createIssuer(config, alterClaims);
    provider.server.on("request", app);
    hub.server.on(
      "request",
      gateway({
        clientId: config.CF_ACCESS_CLIENT_ID,
        clientSecret: config.CF_ACCESS_CLIENT_SECRET,
        appKey: config.APP_KEY,
        verifyIdentity,
      }),
    );
    const web = fileURLToPath(new URL("../public/", import.meta.url));
    site.server.on("request", createApp(config, web));
    return { origin: site.origin, config, close };
  } catch (error) {
    await Promise.allSettled(servers.map((s) => s[Symbol.asyncDispose]()));
    throw error;
  }
}
