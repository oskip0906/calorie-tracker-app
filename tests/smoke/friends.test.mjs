import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "../helpers.mjs";
import { friends } from "../../dist/shared/friends.js";

test("Friends defaults off behind the existing session, origin and browser-only checks", async (t) => {
  const { origin, signIn } = await fixture(t);
  const alice = await signIn();
  assert.equal(alice.info.friends, undefined);
  for (const operation of Object.keys(friends)) {
    const response = await alice.post(operation);
    assert.equal(response.status, 404);
    assert.match(response.headers.get("cache-control"), /no-store/);
  }
  for (const change of [
    { Origin: "https://foreign.invalid" },
    { "X-CSRF-Token": "" },
    { "X-Agent-Token": "fixture" },
    { "X-Server-Key": "fixture" },
  ]) {
    const res = await fetch(origin + "/api/browser/friends_list", {
      method: "POST",
      headers: { ...alice.headers, ...change },
      body: "{}",
    });
    assert.equal(res.status, 403);
  }
});
