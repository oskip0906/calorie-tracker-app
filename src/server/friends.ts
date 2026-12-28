import { createHash } from "node:crypto";
import { z } from "zod";
import { friendSql } from "./friendSql.js";
import { friends, pageSize, type FriendOperation } from "../shared/friends.js";
import { inputLimit, readJson } from "../shared/http.js";
import { friendAccess } from "./friendAccess.js";
import type { Settings } from "./config.js";
import type { createGatewayClient } from "./gateway.js";

type Gateway = ReturnType<typeof createGatewayClient>;
const reply = (status: number, error: string) => ({ status, body: { error } });
const missing = reply(404, "not_found");
const stale = reply(409, "conflict");
const limited = reply(429, "limited");
const unavailable = reply(502, "unavailable");
const result = z.strictObject({
  command: z.enum(["SELECT", "INSERT", "DELETE"]),
  rowCount: z.int().nonnegative(),
  fields: z.array(z.string()),
  rows: z.array(z.record(z.string(), z.unknown())),
});
const envelope = z.strictObject({ results: z.array(result) });
class Refused extends Error {
  constructor(readonly status: number) {
    super();
  }
}

// A proxy may share one address across all users. Key the local burst
// bound by verified identity across sessions, alongside the durable limits.
function accountLimit() {
  const buckets = new Map<string, { until: number; count: number }>();
  return (subject: string) => {
    const key = createHash("sha256").update(subject).digest("hex");
    const now = Date.now();
    for (const [id, item] of buckets) if (item.until <= now) buckets.delete(id);
    const bucket = buckets.get(key);
    if (bucket) return ++bucket.count <= 30;
    if (buckets.size >= 2048) return false;
    buckets.set(key, { until: now + 60000, count: 1 });
    return true;
  };
}

export function createFriends(config: Settings, gateway: Gateway) {
  const admit = accountLimit();
  let pending = 0;
  return async (name: string, payload: unknown, idToken: string, subject: string) => {
    const access = friendAccess(config, subject);
    if (!Object.hasOwn(friends, name) || !access) return missing;
    const { audience, mode } = access;
    const scope = JSON.stringify(audience);
    const operation = friends[name as FriendOperation];
    const parsed = operation.input.safeParse(payload);
    if (!parsed.success) return reply(400, "invalid");
    const input = parsed.data;
    const kind = name.slice("friend_".length);
    const closing = ["remove", "withdraw", "decline", "block", "leave"].includes(kind);
    if (mode === "revoke" && !closing && name !== "friends_list") return missing;
    if (pending >= 24 && !closing) return limited;
    if (pending >= 32) return limited;
    pending++;
    const signal = AbortSignal.timeout(8000);
    const ok = (data: unknown) => ({ status: 200, body: operation.output.parse(data) });
    async function tx(call: (typeof friendSql)[keyof typeof friendSql], ...values: unknown[][]) {
      const statements = call.sql.map((sql, index) => ({ sql, params: values[index] }));
      const mode = call.mode;
      const body = JSON.stringify({ statements, mode });
      if (Buffer.byteLength(body) > inputLimit) throw Error();
      const res = await fetch(config.GATEWAY_ORIGIN + "/v1/db/tx", {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal,
        headers: {
          "Content-Type": "application/json",
          "X-App-Key": config.APP_KEY,
          "CF-Access-Client-Id": config.CF_ACCESS_CLIENT_ID,
          "CF-Access-Client-Secret": config.CF_ACCESS_CLIENT_SECRET,
          Authorization: "Bearer " + idToken,
        },
        body,
      });
      if (res.status !== 200) {
        await res.body?.cancel();
        throw new Refused(res.status);
      }
      const { results } = envelope.parse(
        await readJson(res, call === friendSql.history ? undefined : 128 * 1024),
      );
      if (
        results.length !== statements.length ||
        results.some(
          (r, i) =>
            statements[i]!.sql.split(/\s+/, 1)[0] !== r.command ||
            (r.command === "SELECT" && r.rowCount !== r.rows.length),
        )
      )
        throw Error();
      return results;
    }
    try {
      // A generic Hub read would itself reserve an account slot.
      const profile = await gateway("profile_get", {}, { idToken }, signal);
      if (profile.status !== 200) return profile;
      const { timezone } = profile.body as { timezone: string | null };
      if (!timezone) return reply(409, "profile_required");
      if (["username", "request"].includes(kind) && !admit(subject)) return limited;
      if (name === "friends_list") {
        const [state] = await tx(friendSql.list, [scope]);
        return state?.rowCount === 1 ? ok(state.rows[0]) : unavailable;
      }
      if ("ending" in input) {
        const [pair, week] = await tx(
          friendSql.history,
          [input.id, scope],
          [input.id, scope, input.ending, pageSize, input.page * pageSize],
        );
        if (!pair?.rowCount || !week?.rowCount) return missing;
        if (pair.rowCount !== 1 || week.rowCount !== 1) return unavailable;
        const data = friends.friend_history.output.parse(week.rows[0]);
        if (data.days[6]!.date !== (input.ending ?? data.today)) return unavailable;
        return ok(data);
      }
      if (!("operation_id" in input)) return missing;
      const disconnect = async () => {
        const [, pair, member] = await tx(
          friendSql.disconnect,
          [],
          ["id" in input ? input.id : null, scope, kind],
          ["membership" in input ? input.membership : null, scope, kind],
        );
        if (kind === "leave") return member?.rowCount === 1 ? ok({ ok: true }) : stale;
        return pair?.rowCount === 1 ? ok({ ok: true }) : missing;
      };
      if (["remove", "withdraw", "decline", "unblock", "leave"].includes(kind)) return await disconnect();
      const { operation_id, ...args } = input;
      try {
        const [write] = await tx(friendSql.action, [
          operation_id,
          kind,
          JSON.stringify({ ...args, audience }),
        ]);
        if (write?.rowCount !== 1) return unavailable;
        const { applied } = z.strictObject({ applied: z.boolean() }).parse(write.rows[0]);
        return applied ? ok({ ok: true }) : stale;
      } catch (e) {
        if (kind !== "block" || !(e instanceof Refused && e.status === 429)) throw e;
        // Under the storage cap still end access, without claiming a saved block.
        const removed = await disconnect();
        return removed.status === 200 ? reply(409, "removed") : removed;
      }
    } catch (e) {
      if (e instanceof Refused) {
        if (e.status === 401) return reply(401, "unauthorized");
        if (e.status === 403 || e.status === 404) return missing;
        if (e.status === 409) return stale;
        if (e.status === 429) return limited;
      }
      return unavailable;
    } finally {
      pending--;
    }
  };
}
