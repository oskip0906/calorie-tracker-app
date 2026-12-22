import { once } from "node:events";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { mkdtemp, rm } from "node:fs/promises";
import { setImmediate } from "node:timers/promises";
import assert from "node:assert/strict";
import test from "node:test";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { ElicitRequestSchema, ErrorCode, McpError } from "@modelcontextprotocol/sdk/types.js";

const meal = {
  label: "Example",
  occurred_at: "2026-11-01T01:30:00-04:00",
  items: [{ food: "Soup", portion: "1 cup", kcal: 1 }],
};

async function launch(t, { elicit, saveStatus = 200 }) {
  let saves = 0;
  const api = createServer(async (request, response) => {
    assert.equal(request.method, "POST");
    assert.match(request.url, /^\/api\/agent\/agent_/);
    assert.match(request.headers["x-agent-token"], /^[a-f0-9]{64}$/);
    assert.match(request.headers["content-type"], /^application\/json/);
    let raw = "";
    for await (const chunk of request) raw += chunk;
    const body = JSON.parse(raw);
    assert.ok(!("token" in body));
    const expires_at = "2026-11-02T05:30:00Z";
    const receipt = {
      status: "saved",
      operation_id: body.operation_id,
      saved_at: "2026-11-01T05:30:00Z",
      meal_id: "91a403dc-302d-4840-b047-df408ee08f9c",
    };
    response.setHeader("Content-Type", "application/json");
    if (request.url.endsWith("/agent_save")) {
      saves++;
      response.writeHead(saveStatus).end(JSON.stringify(receipt));
    } else if (request.url.endsWith("/agent_status")) {
      response.end(JSON.stringify({ status: "connected", timezone: "UTC", expires_at }));
    } else if (request.url.endsWith("/agent_operation_status")) {
      response.end(JSON.stringify(receipt));
    } else response.end(JSON.stringify({ request_code: "123456789ABC", expires_at }));
  });
  api.listen(0, "127.0.0.1");
  await once(api, "listening");
  t.after(() => api[Symbol.asyncDispose]());
  const dir = await mkdtemp(join(tmpdir(), "meal-test-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const client = new Client(
    { name: "Smoke", version: "1" },
    { capabilities: elicit ? { elicitation: { form: {} } } : {} },
  );
  if (elicit) client.setRequestHandler(ElicitRequestSchema, elicit);
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("dist/mcp/main.js")],
      env: {
        // connect must find Windows whoami.exe and icacls.exe without PATH.
        PATH: dir,
        CALORIE_TRACKER_URL: "http://127.0.0.1:" + api.address().port,
        CALORIE_TRACKER_AGENT_FILE: join(dir, "agent.json"),
      },
    }),
  );
  t.after(() => client.close());
  async function call(name, args, fail = false) {
    const response = await client.callTool({ name, arguments: args });
    assert.equal(!!response.isError, fail, name);
    return JSON.parse(response.content[0].text);
  }
  await call("connect", { client_name: "Test" });
  return { client, call, saveCount: () => saves };
}

test("an uncertain save requires a receipt check before retry or correction", async (t) => {
  const { call, saveCount } = await launch(t, { saveStatus: 504 });
  const { draft_id } = await call("preview_meal", meal);
  const unknown = await call("save_meal", { draft_id }, true);
  assert.equal(unknown.operation_id, draft_id);
  assert.match(unknown.message, /unknown.*operation_status/);
  await call("save_meal", { draft_id }, true);
  await call("preview_meal", meal, true);
  assert.equal(saveCount(), 1);
  assert.equal((await call("operation_status", { operation_id: draft_id })).status, "saved");
  assert.notEqual((await call("preview_meal", meal)).draft_id, draft_id);
});

test("a 429 with a matching receipt body is an error and blocks automatic resubmission", async (t) => {
  const { call, saveCount } = await launch(t, { saveStatus: 429 });
  const { draft_id } = await call("preview_meal", meal);
  const outcome = await call("save_meal", { draft_id }, true);
  assert.equal(outcome.operation_id, draft_id);
  assert.match(outcome.message, /429.*limit.*operation_status/);
  assert.doesNotMatch(JSON.stringify(outcome), /saved|meal_id|Refresh Today/);
  await call("save_meal", { draft_id }, true);
  assert.equal(saveCount(), 1);
  assert.equal((await call("operation_status", { operation_id: draft_id })).status, "saved");
});

test("confirmation timeout sends no save and allows confirmation of the same draft again", async (t) => {
  let prompts = 0;
  const { call, saveCount } = await launch(t, {
    async elicit() {
      // Simulate the SDK timeout without waiting for the confirmation window.
      if (++prompts === 1) throw new McpError(ErrorCode.RequestTimeout, "Request timed out");
      return { action: "accept", content: { confirm: true } };
    },
  });
  const { draft_id } = await call("preview_meal", meal);
  const message = await call("save_meal", { draft_id }, true);
  assert.equal(saveCount(), 0);
  assert.match(message, /confirmation timed out.*nothing was saved.*same draft/i);
  assert.equal((await call("save_meal", { draft_id })).status, "saved");
  assert.equal(prompts, 2);
  assert.equal(saveCount(), 1);
});

test("client cancellation frees the adapter, ignores late answers and requires fresh confirmation", async (t) => {
  const firstForm = Promise.withResolvers();
  let prompts = 0;
  const { client, call, saveCount } = await launch(t, {
    async elicit() {
      if (++prompts === 1) await firstForm.promise;
      return { action: "accept", content: { confirm: true } };
    },
  });
  const { draft_id } = await call("preview_meal", meal);
  await assert.rejects(
    client.callTool({ name: "save_meal", arguments: { draft_id } }, undefined, { timeout: 500 }),
    { code: ErrorCode.RequestTimeout },
  );
  assert.equal(prompts, 1);
  await client.ping(); // Let the adapter process the cancellation with the form still open.
  assert.equal((await call("connection_status", {})).status, "connected");

  firstForm.resolve();
  await setImmediate(); // Let the SDK send the late answer before the next request.
  await call("connection_status", {});
  assert.equal(saveCount(), 0);
  assert.equal((await call("save_meal", { draft_id })).status, "saved");
  assert.equal(prompts, 2);
  assert.equal(saveCount(), 1);
});
