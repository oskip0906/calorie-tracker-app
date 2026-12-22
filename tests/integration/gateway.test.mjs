import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { startDisposable } from "../../scripts/disposable.mjs";
import { applyCookies, browserFlow, cookie } from "../helpers.mjs";
import { openJournal } from "./journal.mjs";

async function adapter(t, origin) {
  const dir = await mkdtemp(join(tmpdir(), "tracker-integration-"));
  const client = new Client(
    { name: "Integration", version: "1" },
    { capabilities: { elicitation: { form: {} } } },
  );
  t.after(async () => {
    await client.close();
    await rm(dir, { recursive: true, force: true });
  });
  let confirmations = 0;
  client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
    assert.match(params.message, /Synthetic lunch/);
    confirmations++;
    return { action: "accept", content: { confirm: true } };
  });
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("dist/mcp/main.js")],
      env: { CALORIE_TRACKER_URL: origin, CALORIE_TRACKER_AGENT_FILE: join(dir, "grant.json") },
    }),
  );
  return async (name, args = {}, refused = false) => {
    const reply = await client.callTool({ name, arguments: args });
    assert.equal(!!reply.isError, refused, name);
    if (name === "save_meal") assert.equal(confirmations, 1);
    return JSON.parse(reply.content[0].text);
  };
}

test("disposable gateway browser and agent smoke", async (t) => {
  const { origin, signIn, close } = browserFlow(await startDisposable());
  t.after(close);
  const alice = await signIn("fresh-1");
  const bob = await signIn("fresh-2");
  assert.deepEqual(await alice("profile_get"), { timezone: null });
  assert.deepEqual(await bob("profile_get"), { timezone: null });
  assert.equal((await alice.post("grants_list")).status, 409);
  const checkPaging = await openJournal(t, origin);
  await bob("profile_set", { timezone: "America/Toronto" });
  assert.equal((await alice("profile_get")).timezone, "UTC");
  assert.equal((await bob("profile_get")).timezone, "America/Toronto");

  const meal = {
    label: "Synthetic lunch",
    occurred_at: "2026-03-08T12:30:00.123456Z",
    notes: "Synthetic",
    items: [{ food: "Soup", portion: "1 bowl", kcal: 120.125 }],
  };
  const row = await alice("meal_create", { meal });
  assert.equal(row.occurred_at, meal.occurred_at);
  assert.equal((await alice("meal_get", { id: row.id })).label, meal.label);
  assert.equal((await bob.post("meal_get", { id: row.id })).status, 404);
  assert.equal((await bob.post("meal_update", { id: row.id, revision: 1, meal })).status, 404);
  assert.equal((await bob.post("meal_delete", { id: row.id, revision: 1 })).status, 404);
  const changed = await alice("meal_update", { id: row.id, revision: 1, meal: { ...meal, label: "Updated" } });
  assert.equal(changed.revision, 2);
  assert.equal((await alice("meal_get", { id: row.id })).label, "Updated");
  await alice("meal_delete", { id: row.id, revision: 2 });
  assert.equal((await alice.post("meal_get", { id: row.id })).status, 404);

  const ids = new Set();
  for (let i = 0; i < 22; i++) {
    const fraction = i < 2 ? "123456" : String(i).padStart(6, "0");
    const occurred_at = "2026-03-08T12:30:00." + fraction + "Z";
    ids.add((await alice("meal_create", { meal: { ...meal, occurred_at } })).id);
  }
  const range = { ending: "2026-03-08", week: false, cursor_time: null, cursor_id: null };
  const first = await alice("history", range);
  assert.equal(first.meals.length, 20);
  assert.equal(first.has_more, true);
  assert.equal(first.days[0].count, 22);
  assert.equal(first.total_kcal, 22 * 120.125);
  const last = first.meals.at(-1);
  const second = await alice("history", { ...range, cursor_time: last.occurred_at, cursor_id: last.id });
  assert.equal(second.has_more, false);
  assert.equal(second.meals.length, 2);
  assert.equal(second.version, first.version);
  assert.deepEqual(new Set([...first.meals, ...second.meals].map((entry) => entry.id)), ids);
  assert.equal((await bob("history", range)).meals.length, 0);
  await checkPaging(range.ending);

  const agent = await adapter(t, origin);
  const { request_code: code } = await agent("connect", { client_name: "Synthetic agent" });
  assert.equal((await agent("connection_status")).status, "pending");
  await alice("connection_request", { code, decision: "review" });
  await alice("connection_request", { code, decision: "approve" });
  assert.equal((await agent("connection_status")).status, "connected");
  assert.equal((await bob.post("revoke_access", { code })).status, 404);
  const { draft_id } = await agent("preview_meal", meal);
  const receipt = await agent("save_meal", { draft_id });
  assert.equal(receipt.status, "saved");
  assert.deepEqual(await agent("save_meal", { draft_id }), receipt);
  assert.equal((await agent("operation_status", { operation_id: draft_id })).meal_id, receipt.meal_id);
  assert.equal((await agent("get_day", { date: range.ending })).total_kcal, 23 * 120.125);
  assert.equal((await alice("history", range)).days[0].count, 23);
  assert.equal((await bob("history", range)).days[0].count, 0);
  await alice("revoke_access", { code });
  await agent("connection_status", {}, true);
  await agent("save_meal", { draft_id }, true);
  const logout = await fetch(origin + "/api/logout", { method: "POST", headers: alice.headers, body: "{}" });
  assert.equal(logout.status, 200);
  assert.equal(cookie(logout, "tracker-session"), "tracker-session=");
  assert.equal(applyCookies(logout, alice.headers.Cookie), "");
  const returning = await signIn("fresh-1");
  assert.equal((await returning("history", range)).days[0].count, 23);
});

test("disposable issuer renews an expired session, then refuses the next grant", async (t) => {
  const { config, origin, signIn, close } = browserFlow(await startDisposable());
  t.after(close);
  async function policy(id_token_ttl, refuse_refresh) {
    const response = await fetch(config.OIDC_ISSUER + "/test/control", {
      method: "POST",
      redirect: "error",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ id_token_ttl, refuse_refresh }),
    });
    assert.equal(response.status, 200);
  }
  t.after(() => policy(3600, false));
  await policy(3, false);
  const alice = await signIn("alice-dev");
  const check = () => fetch(origin + "/api/session", { headers: alice.headers });
  await wait(Date.parse(alice.info.expires_at) - Date.now() + 100);
  const renewed = await check();
  const info = await renewed.json();
  assert.equal(info.csrf, alice.info.csrf);
  assert.ok(Date.parse(info.expires_at) > Date.now());
  alice.headers.Cookie = applyCookies(renewed, alice.headers.Cookie);
  assert.equal((await alice("profile_get")).timezone, "America/Toronto");
  await policy(3, true);
  await wait(Date.parse(info.expires_at) - Date.now() + 100);
  const denied = await check();
  assert.deepEqual(await denied.json(), { authenticated: false });
  alice.headers.Cookie = applyCookies(denied, alice.headers.Cookie);
  assert.deepEqual(await (await check()).json(), { authenticated: false });
});
