import test from "node:test";
import assert from "node:assert/strict";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createMealServer } from "../../dist/mcp/main.js";

const meal = {
  label: "Lunch",
  occurred_at: "2026-03-08T12:30:00-04:00",
  notes: "Synthetic",
  items: [{ food: "Soup", portion: "1 bowl", kcal: 90.125 }],
};
const status = { status: "connected", timezone: "America/Toronto", expires_at: "2030-01-01T00:00:00Z" };
test("stateless drafts require confirmation, bind to grant and preserve retry identity", async (t) => {
  let failure = 0;
  const saves = [];
  const gateway = async (name, args) => {
    if (name === "agent_save") {
      saves.push(args);
      if (failure) return { status: failure, body: {} };
      return {
        status: 200,
        body: {
          operation_id: args.operation_id,
          status: "saved",
          meal_id: "f0d3b9c7-2d35-4e13-a7fa-a4ac5f0f2b39",
          saved_at: "2026-03-08T17:00:00Z",
        },
      };
    }
    if (name === "agent_operation_status")
      return { status: 200, body: { operation_id: args.operation_id, status: "unknown" } };
    throw Error("unexpected call");
  };
  async function open(token) {
    const server = createMealServer(gateway, token, status);
    const client = new Client({ name: "test", version: "1" });
    const [a, b] = InMemoryTransport.createLinkedPair();
    await Promise.all([server.connect(a), client.connect(b)]);
    t.after(() => client.close());
    return client;
  }
  const alice = await open("alice"),
    other = await open("other");
  async function call(client, name, args, error = false) {
    const response = await client.callTool({ name, arguments: args });
    assert.equal(!!response.isError, error);
    return JSON.parse(response.content[0].text);
  }
  assert.equal((await alice.listTools()).tools.length, 6);
  await call(alice, "preview_meal", { ...meal, photo: "x" }, true);
  const draft = await call(alice, "preview_meal", meal);
  assert.equal(draft.total_kcal, 90.125);
  assert.match(draft.preview, /Soup/);
  await call(alice, "save_meal", { draft_id: draft.draft_id }, true);
  await call(other, "save_meal", { draft_id: draft.draft_id, confirmed: true }, true);
  await call(alice, "save_meal", { draft_id: draft.draft_id + "x", confirmed: true }, true);
  failure = 502;
  const uncertain = await call(alice, "save_meal", { draft_id: draft.draft_id, confirmed: true }, true);
  assert.equal(uncertain.operation_id, draft.operation_id);
  assert.match(uncertain.message, /operation_status/);
  assert.equal(
    (await call(alice, "operation_status", { operation_id: draft.operation_id })).status,
    "unknown",
  );
  failure = 429;
  assert.match(
    (await call(alice, "save_meal", { draft_id: draft.draft_id, confirmed: true }, true)).message,
    /429/,
  );
  failure = 0;
  const fresh = await open("alice");
  assert.equal(
    (await call(fresh, "save_meal", { draft_id: draft.draft_id, confirmed: true })).status,
    "saved",
  );
  assert.ok(saves.every((s) => s.operation_id === draft.operation_id));
  assert.deepEqual(saves.at(-1).meal, meal);
});
