import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { execFileSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema } from "@modelcontextprotocol/sdk/types.js";
import { fixture } from "../helpers.mjs";

const meal = {
  label: "Lunch",
  occurred_at: "2026-03-08T12:30:00-04:00",
  notes: "Synthetic",
  items: [
    { food: "Soup", portion: "1 bowl", kcal: 90.125 },
    { food: "Bread", portion: "1 slice", kcal: 30.375 },
  ],
};

test("stdio pairing, correction, consent, retry, restart and revocation", async (t) => {
  const { origin, signIn } = await fixture(t);
  const browser = await signIn("alice");
  await browser("profile_set", { timezone: "America/Toronto" });
  const dir = await mkdtemp(join(tmpdir(), "meal-test-"));
  const file = join(dir, "agent.json");
  t.after(() => rm(dir, { recursive: true, force: true }));
  let approve = false,
    prompts = 0;
  async function launch(elicit) {
    const client = new Client(
      { name: "Test", version: "1" },
      { capabilities: elicit ? { elicitation: { form: {} } } : {} },
    );
    if (elicit)
      client.setRequestHandler(ElicitRequestSchema, async ({ params }) => {
        assert.ok(params.message.includes("Soup"));
        prompts++;
        return approve ? { action: "accept", content: { confirm: true } } : { action: "decline" };
      });
    await client.connect(
      new StdioClientTransport({
        command: process.execPath,
        args: [resolve("dist/mcp/main.js")],
        env: {
          CALORIE_TRACKER_AGENT_FILE: file,
          CALORIE_TRACKER_URL: origin,
        },
      }),
    );
    t.after(() => client.close());
    return client;
  }
  let client = await launch(true);
  assert.equal((await client.listTools()).tools.length, 7);
  async function tool(name, args = {}, fail = false) {
    const response = await client.callTool({ name, arguments: args });
    assert.equal(!!response.isError, fail, name);
    return JSON.parse(response.content[0].text);
  }
  const request = await tool("connect", { client_name: "Test" });
  assert.ok(!("token" in request));
  if (process.platform === "win32") {
    const acl = execFileSync(join(process.env.SystemRoot, "System32", "icacls.exe"), [file], {
      encoding: "utf8",
    });
    assert.ok(!acl.includes("(I)") && acl.includes("(F)"));
  } else assert.equal((await stat(file)).mode & 0o777, 0o600);
  const code = request.request_code;
  assert.equal(request.link, origin + "/#connections/" + code);
  assert.equal((await tool("connection_status")).status, "pending");
  await tool("preview_meal", meal, true);
  await browser("connection_request", { code, decision: "approve" });
  assert.equal((await tool("connection_status")).timezone, "America/Toronto");
  await tool("preview_meal", { ...meal, photo: "x" }, true);
  const first = await tool("preview_meal", meal);
  assert.equal(first.total_kcal, 120.5);
  assert.ok(first.preview.includes("UTC-04:00"));
  const revised = { ...meal, items: [meal.items[0]] };
  const second = await tool("preview_meal", revised);
  await tool("save_meal", { draft_id: first.draft_id }, true);
  await tool("save_meal", { draft_id: second.draft_id });
  assert.equal(
    (await browser("history", { ending: "2026-03-08", week: false, cursor_time: null, cursor_id: null }))
      .meals.length,
    0,
  );
  approve = true;
  const { draft_id } = await tool("preview_meal", revised);
  const receipt = await tool("save_meal", { draft_id });
  assert.equal(receipt.status, "saved");
  assert.deepEqual(await tool("save_meal", { draft_id }), receipt);
  assert.equal(prompts, 2);
  await client.close();
  client = await launch(false);
  assert.equal((await tool("operation_status", { operation_id: draft_id })).status, "saved");
  for (const name of ["get_day", "get_history"]) {
    const data = await tool(name, { date: "2026-03-08" });
    assert.equal(data.meals.length, 1);
    assert.deepEqual(data.meals[0].items, revised.items);
    assert.equal(data.total_kcal, 90.125);
  }
  const third = await tool("preview_meal", meal);
  assert.equal((await tool("save_meal", { draft_id: third.draft_id })).status, "saved");
  await browser("revoke_access", { code });
  await tool("connection_status", {}, true);
});
