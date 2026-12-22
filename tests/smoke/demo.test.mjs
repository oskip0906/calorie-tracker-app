import { strict as assert } from "node:assert";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { startDemo } from "../../scripts/demo.mjs";

test("a busy port preserves the listen error", async () => {
  const occupied = createServer();
  occupied.listen(0, "127.0.0.1");
  await once(occupied, "listening");
  try {
    await assert.rejects(startDemo({ port: occupied.address().port }), { code: "EADDRINUSE" });
    assert.equal(occupied.listening, true);
  } finally {
    await occupied[Symbol.asyncDispose]();
  }
});

test("startup failure releases listeners and preserves the original error", async () => {
  const probe = createServer();
  probe.listen(0, "127.0.0.1");
  await once(probe, "listening");
  const port = probe.address().port;
  await probe[Symbol.asyncDispose]();
  const failure = new Error("synthetic gateway failure");
  await assert.rejects(
    startDemo({
      port,
      gateway: () => {
        throw failure;
      },
    }),
    (error) => error === failure,
  );
  const replacement = createServer();
  replacement.listen(port, "127.0.0.1");
  await once(replacement, "listening");
  await replacement[Symbol.asyncDispose]();
});
