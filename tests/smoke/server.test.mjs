import assert from "node:assert/strict";
import { fixture } from "../helpers.mjs";
import { settings } from "../../dist/server/config.js";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";

test("site serves only static assets and same-origin API, without public configuration", async (t) => {
  const { origin: base, config } = await fixture(t);
  const page = await fetch(base);
  const policy = page.headers.get("content-security-policy");
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /'unsafe-(eval|inline)'/);
  const html = await page.text();
  assert.match(html, /<title>Calorie Tracker<\/title>/);
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  assert.equal((await fetch(base + asset)).status, 200);
  const icon = html.match(/<link rel="icon" href="(\/assets\/[^"]+)"/)?.[1];
  assert.ok(icon, "Expected a local favicon in the built page");
  const favicon = await fetch(base + icon);
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get("content-type"), /^image\//);
  assert.equal((await fetch(base + "/api/config")).status, 404);
  assert.match(policy, /connect-src 'self';/);
  const script = await (await fetch(base + asset)).text();
  const plate = script.match(/\/assets\/supper-[\w-]+\.svg/)?.[0];
  assert.ok(plate, "Expected the journal illustration to be served from the app");
  const drawing = await fetch(base + plate);
  assert.equal(drawing.status, 200);
  assert.match(drawing.headers.get("content-type"), /^image\/svg\+xml/);
  assert.doesNotMatch(script, /data:image\/svg/);
  assert.doesNotMatch(script, /CF-Access-Client|X-App-Key|X-Agent-Token|GATEWAY_ORIGIN|OIDC_CLIENT_SECRET/i);
  assert.doesNotMatch(script, /refresh_token|id_token|access_token|refreshTokenGrant/i);
  for (const secret of Object.values(config)) assert.ok(!script.includes(secret));
  assert.deepEqual(await (await fetch(base + "/api/health")).json(), { ok: true });
  for (const path of ["/api/meals", "/.env.local", "/src/server/app.ts", "/agent.json", "/missing"])
    assert.equal((await fetch(base + path)).status, 404);
  assert.deepEqual(await (await fetch(base + "/api/session")).json(), { authenticated: false });
  assert.throws(() => settings(config), /Invalid URL/);
  const deployed = {
    ...config,
    APP_ORIGIN: "https://tracker.invalid",
    OIDC_ISSUER: "https://login.invalid/tenant",
    GATEWAY_ORIGIN: "https://gateway.invalid",
  };
  assert.doesNotThrow(() => settings(deployed));
  for (const change of [
    { SESSION_KEY: "short" },
    { APP_KEY: "" },
    { OIDC_CLIENT_SECRET: "" },
    { APP_ORIGIN: "https://tracker.invalid/other" },
    { GATEWAY_ORIGIN: "https://example.invalid?x" },
    { OIDC_ISSUER: "https://user:pass@identity.invalid" },
    { OIDC_ISSUER: "http://127.0.0.1:3000" },
  ])
    assert.throws(() => settings({ ...deployed, ...change }));
});
test("stdio lists the tools without a database and rejects unexpected inputs", async (t) => {
  const client = new Client({ name: "Smoke", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("dist/mcp/main.js")],
      env: {
        CALORIE_TRACKER_URL: "http://127.0.0.1:3000",
        CALORIE_TRACKER_AGENT_FILE: resolve("dist/missing-grant"),
      },
    }),
  );
  t.after(() => client.close());
  const { tools } = await client.listTools();
  assert.deepEqual(tools.map((t) => t.name).sort(), [
    "connect",
    "connection_status",
    "get_day",
    "get_history",
    "operation_status",
    "preview_meal",
    "save_meal",
  ]);
  for (const tool of tools) {
    const result = await client.callTool({ name: tool.name, arguments: { unexpected: "private-input" } });
    assert.ok(result.isError);
    assert.ok(!JSON.stringify(result).includes("private-input"));
  }
});
