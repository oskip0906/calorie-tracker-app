// Optional test stack. Do not read .env or inherit the hosted app's settings.
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createApp } from "../dist/server/app.js";
import { settings } from "../dist/server/config.js";

export async function startDisposable() {
  const file = process.env.DEV_CONFIG_FILE;
  if (!file) throw Error("Set DEV_CONFIG_FILE and NODE_EXTRA_CA_CERTS from the disposable stack.");
  const dev = JSON.parse(await readFile(file, "utf8"));
  if (
    dev.gateway_origin !== "https://127.0.0.1:18443" ||
    dev.oidc_issuer !== "https://127.0.0.1:18444" ||
    dev.oidc_client_id !== "calorie-tracker-local" ||
    dev.postgres_port !== 55532
  )
    throw Error("Expected the disposable gateway on its default loopback ports.");

  const server = createServer().listen(0, "127.0.0.1");
  await once(server, "listening");
  const close = () => server[Symbol.asyncDispose]();
  try {
    const origin = "http://127.0.0.1:" + server.address().port;
    const config = settings(
      {
        APP_ORIGIN: origin,
        SESSION_KEY: randomBytes(32).toString("hex"),
        OIDC_ISSUER: dev.oidc_issuer,
        OIDC_CLIENT_ID: dev.oidc_client_id,
        OIDC_CLIENT_SECRET: dev.oidc_client_secret,
        GATEWAY_ORIGIN: dev.gateway_origin,
        CF_ACCESS_CLIENT_ID: dev.cf_access_client_id,
        CF_ACCESS_CLIENT_SECRET: dev.cf_access_client_secret,
        APP_KEY: dev.app_key,
      },
      true,
    );
    server.on("request", createApp(config, fileURLToPath(new URL("../public/", import.meta.url))));
    return { config, origin, close };
  } catch (error) {
    await close();
    throw error;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const { origin } = await startDisposable();
  console.log("Calorie Tracker with disposable data running at " + origin);
}
