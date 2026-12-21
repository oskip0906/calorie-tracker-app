import assert from "node:assert/strict";
import { once } from "node:events";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { resolve } from "node:path";

const url = "http://127.0.0.1:54321",
  key = "sb_publishable_test";
process.env.SUPABASE_URL = url;
process.env.SUPABASE_PUBLISHABLE_KEY = key;
const { app } = await import("../../dist/server/app.js");
test("loopback site, restricted public configuration, CSP and no private routes", async (t) => {
  const server = app.listen(0, "127.0.0.1");
  t.after(() => server[Symbol.asyncDispose]());
  await once(server, "listening");
  const base = "http://127.0.0.1:" + server.address().port;
  const page = await fetch(base);
  const policy = page.headers.get("content-security-policy");
  assert.match(policy, /frame-ancestors 'none'/);
  assert.doesNotMatch(policy, /'unsafe-eval'/);
  const html = await page.text();
  assert.match(html, /<title>Calorie Tracker<\/title>/);
  const asset = html.match(/src="(\/assets\/[^"]+\.js)"/)[1];
  assert.equal((await fetch(base + asset)).status, 200);
  const icon = html.match(/<link rel="icon" href="(\/assets\/[^"]+)"/)?.[1];
  assert.ok(icon, "Expected a local favicon in the built page");
  const favicon = await fetch(base + icon);
  assert.equal(favicon.status, 200);
  assert.match(favicon.headers.get("content-type"), /^image\//);
  assert.deepEqual(await (await fetch(base + "/api/config")).json(), { url, key });
  assert.deepEqual(await (await fetch(base + "/api/health")).json(), { ok: true });
  for (const path of ["/api/meals", "/.env.local", "/src/server/app.ts", "/agent.json", "/missing"])
    assert.equal((await fetch(base + path)).status, 404);
  const { config } = await import("../../dist/shared/local.js");
  process.env.SUPABASE_PUBLISHABLE_KEY = "private-value";
  assert.throws(config, /publishable/);
});
test("stdio lists the tools without a database and rejects unexpected inputs", async (t) => {
  const client = new Client({ name: "Smoke", version: "1" });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("dist/mcp/main.js")],
      env: {
        SUPABASE_URL: url,
        SUPABASE_PUBLISHABLE_KEY: key,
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
