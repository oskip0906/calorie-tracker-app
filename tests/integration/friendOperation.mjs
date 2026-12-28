// Disposable Hub only. The owner has a small journal and no Friends membership.
// db is the fixture observer. action sends the allowlisted INSERT as that owner.
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";

export async function checkFriendOperation(owner, db, action) {
  // Sequence increments survive rollback. Count the INSERT itself, even if it
  // would insert zero rows or a later constraint would undo the whole backfill.
  await db.query(`
    CREATE SEQUENCE api.copy_attempts;
    GRANT USAGE ON SEQUENCE api.copy_attempts TO ah_calorie_tracker;
    CREATE FUNCTION public.observe_copy() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN
      PERFORM nextval('api.copy_attempts');
      RETURN NULL;
    END $$;
    CREATE TRIGGER observe_copy BEFORE INSERT ON api.friend_entries
      FOR EACH STATEMENT EXECUTE FUNCTION public.observe_copy();
  `);
  const attempts = async () => {
    const { rows } = await db.query("SELECT is_called, last_value::int FROM api.copy_attempts");
    return rows[0].is_called ? rows[0].last_value : 0;
  };
  const join = { operation_id: randomUUID(), name: "alice", previous: null };
  const retry = async (input = join) => {
    const reply = await owner.post("friend_username", input);
    assert.equal(reply.status, 409);
    assert.deepEqual(await reply.json(), { error: "conflict" });
  };
  try {
    assert.deepEqual(await owner("friend_username", join), { ok: true });
    const before = await owner("friends_list");
    await retry();
    assert.deepEqual(await owner("friends_list"), before);
    const requestId = randomUUID();
    await action(requestId, "request", { name: "absent", from: join.name }, 200);
    await owner("friend_leave", { operation_id: randomUUID(), membership: before.membership });
    assert.equal(await attempts(), 1);

    // The original payload would now enroll the owner and copy the journal again.
    await retry();
    await retry();
    assert.equal(await attempts(), 1, "reused ID attempted a copy");
    await retry({ ...join, operation_id: requestId });
    await action(null, "username", { name: join.name, previous: null }, 400);
    await action(join.operation_id, "request", { name: "bob", from: join.name }, 409);
    assert.equal(await attempts(), 1, "invalid ID attempted a copy");
    assert.equal((await owner("friends_list")).membership, null);

    // A validation error leaves the ID available for a corrected retry.
    const fresh = { ...join, operation_id: randomUUID() };
    await action(fresh.operation_id, "username", { name: true, previous: null }, 400);
    assert.equal(await attempts(), 1);
    assert.deepEqual(await owner("friend_username", fresh), { ok: true });
    assert.equal(await attempts(), 2);
    const after = await owner("friends_list");
    assert.equal(after.username, join.name);
    assert.notEqual(after.membership, before.membership);
  } finally {
    await db.query(`
      DROP TRIGGER observe_copy ON api.friend_entries;
      DROP FUNCTION public.observe_copy();
      DROP SEQUENCE api.copy_attempts;
    `);
  }
}
