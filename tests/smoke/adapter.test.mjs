import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { SignJWT } from "jose";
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

async function open(t, gateway, token) {
  const server = createMealServer(gateway, token, status);
  const client = new Client({ name: "test", version: "1" });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await Promise.all([server.connect(a), client.connect(b)]);
  t.after(() => client.close());
  return client;
}

async function call(client, name, args, error = false) {
  const response = await client.callTool({ name, arguments: args });
  assert.equal(!!response.isError, error);
  return JSON.parse(response.content[0].text);
}

test("stateless drafts require confirmation, bind to grant and preserve retry identity", async (t) => {
  let failure = 0;
  const saves = [];
  const gateway = async (name, args) => {
    if (name === "agent_save") {
      saves.push(args);
      if (failure) return { status: failure, body: {} };
      return receipt(args.operation_id);
    }
    if (name === "agent_operation_status")
      return { status: 200, body: { operation_id: args.operation_id, status: "unknown" } };
    throw Error("unexpected call");
  };
  const alice = await open(t, gateway, "alice"),
    other = await open(t, gateway, "other");
  assert.equal((await alice.listTools()).tools.length, 7);
  await call(alice, "preview_meal", { ...meal, photo: "x" }, true);
  const draft = await call(alice, "preview_meal", meal);
  assert.equal(draft.total_kcal, 90.125);
  assert.match(draft.preview, /Soup/);
  await call(alice, "save_meal", { draft_id: draft.draft_id }, true);
  await call(other, "save_meal", { draft_id: draft.draft_id, confirmed: true }, true);
  await call(alice, "save_meal", { draft_id: draft.draft_id + "x", confirmed: true }, true);
  assert.equal(saves.length, 0);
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
  const fresh = await open(t, gateway, "alice");
  assert.equal(
    (await call(fresh, "save_meal", { draft_id: draft.draft_id, confirmed: true })).status,
    "saved",
  );
  assert.ok(saves.every((s) => s.operation_id === draft.operation_id));
  assert.deepEqual(saves.at(-1).meal, meal);
});

function receipt(operation_id) {
  return {
    status: 200,
    body: {
      operation_id,
      status: "saved",
      meal_id: "f0d3b9c7-2d35-4e13-a7fa-a4ac5f0f2b39",
      saved_at: "2026-03-08T17:00:00Z",
    },
  };
}

test("compact and legacy drafts save the exact preview across servers for five minutes", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const saves = [];
  const gateway = async (name, args) => {
    if (name !== "agent_save") return { status: 503 };
    saves.push(args);
    return receipt(args.operation_id);
  };
  const first = await open(t, gateway, "alice");
  const fresh = await open(t, gateway, "alice");
  const other = await open(t, gateway, "bob");
  const key = createHash("sha256").update("calorie-tracker:mcp:draft:v1\0").update("alice").digest();
  const examples = [meal, {
    ...meal,
    notes: "",
    occurred_at: "2026-11-01T01:30:00.123456-04:00",
    items: Array.from({ length: 50 }, (_, i) => ({ food: "🍜 " + i, portion: "½ bowl", kcal: i + 0.001 })),
  }];
  const ids = [];
  for (const example of examples) {
    const { draft_id, operation_id } = await call(first, "preview_meal", example);
    const legacy = await new SignJWT({ meal: example, operation_id, timezone: status.timezone })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(key);
    const size = (id) => JSON.stringify({ draft_id: id, confirmed: true }).length;
    t.diagnostic(example.items.length + " items, save input bytes " + size(legacy) + " -> " + size(draft_id));
    assert.ok(size(draft_id) < size(legacy) * 0.55);
    for (const id of [legacy, draft_id]) {
      const input = { draft_id: id, confirmed: true };
      await call(other, "save_meal", input, true);
      ids.push({ input, expected: { meal: example, operation_id } });
    }
  }
  assert.deepEqual(saves, []);
  t.mock.timers.tick(299000);
  for (const { input, expected } of ids) {
    const result = await call(fresh, "save_meal", input);
    assert.equal(result.operation_id, expected.operation_id);
    assert.deepEqual(saves.at(-1), expected);
  }
  t.mock.timers.tick(1000);
  for (const { input } of ids) assert.match(await call(fresh, "save_meal", input, true), /expired/);
  assert.equal(saves.length, ids.length);
});

test("confirmation writes first and returns the receipt even when both reads hang", { timeout: 3000 }, async (t) => {
  const calls = [];
  const reads = [];
  const client = await open(t, async (name, args, credential, signal) => {
    calls.push(name);
    if (name === "agent_save") return receipt(args.operation_id);
    reads.push(signal);
    return new Promise(() => {});
  }, "alice");
  const { tools } = await client.listTools();
  const save = tools.find((tool) => tool.name === "save_meal");
  const draft = await call(client, "preview_meal", meal);
  for (const text of [save.description, draft.message]) {
    assert.match(text, /explicit human approval/);
    assert.match(text, /immediately call save_meal as the next and only tool/);
    assert.match(text, /corrections preview again/);
  }
  assert.deepEqual(calls, []);
  const start = performance.now();
  const saved = await call(client, "save_meal", { draft_id: draft.draft_id, confirmed: true });
  const elapsed = performance.now() - start;
  t.diagnostic("Stalled reads, save returned in " + Math.round(elapsed) + " ms");
  assert.ok(elapsed < 1500);
  assert.deepEqual(calls, ["agent_save", "agent_history", "agent_history"]);
  assert.ok(reads.every((signal) => signal.aborted));
  assert.equal(saved.operation_id, draft.operation_id);
  assert.equal(saved.status, "saved");
  assert.equal(saved.daily_goal.status, "unavailable");
  assert.equal(saved.message, "Saved ~90 kcal. Daily goal progress unavailable.");
  assert.equal(saved.preview, undefined);
});
