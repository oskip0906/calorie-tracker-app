import { createHash, createHmac, randomBytes, randomInt, randomUUID } from "node:crypto";
import { z } from "zod";
import { friends, type FriendOperation } from "../shared/friends.js";
import { inputLimit, readJson } from "../shared/http.js";
import { friendAccess } from "./friendAccess.js";
import type { Settings } from "./config.js";
import type { createGatewayClient } from "./gateway.js";

type Gateway = ReturnType<typeof createGatewayClient>;
type Statement = { sql: string; params: unknown[] };
const stmt = (sql: string, ...params: unknown[]): Statement => ({ sql, params });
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

const list = (audience: string) =>
  stmt(
    `SELECT
  (SELECT jsonb_build_object('id',id,'expires_at',expires) FROM api.friend_invites
     WHERE expires > clock_timestamp()) AS invite,
  coalesce((SELECT jsonb_agg(jsonb_build_object('id',receipt,'name',alias,'phrase',phrase))
    FROM api.friend_requests WHERE api.friend_allowed(auth.subject(),claimant,$1::jsonb)), '[]') AS requests,
  coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',l.id,'version',l.version,'name',CASE WHEN l.lo=auth.subject() THEN l.name_hi ELSE l.name_lo END,
      'phrase',l.phrase,
      'outgoing',EXISTS(SELECT FROM api.friend_shares WHERE link=l.id AND giver=auth.subject()),
      'incoming',EXISTS(SELECT FROM api.friend_shares WHERE link=l.id AND giver<>auth.subject())
    ) ORDER BY l.id) FROM api.friend_links l WHERE api.friend_allowed(l.lo,l.hi,$1::jsonb)), '[]') AS friends,
  coalesce((SELECT jsonb_agg(jsonb_build_object(
      'id',CASE WHEN lo=auth.subject() THEN block_lo ELSE block_hi END,
      'name',CASE WHEN lo=auth.subject() THEN name_lo ELSE name_hi END,'phrase',phrase))
    FROM (
      SELECT * FROM api.friend_guards WHERE api.friend_allowed(lo,hi,$1::jsonb)
        AND ((lo=auth.subject() AND block_lo IS NOT NULL) OR (hi=auth.subject() AND block_hi IS NOT NULL))
      ORDER BY closed DESC,lo,hi LIMIT 100
    ) blocked), '[]') AS blocks`,
    audience,
  );

const history = (id: string, audience: string) => [
  stmt(
    "SELECT 1 AS admitted FROM api.friend_links WHERE id=$1 AND api.friend_allowed(lo,hi,$2::jsonb) FOR SHARE",
    id,
    audience,
  ),
  stmt(
    "SELECT 1 AS admitted FROM api.friend_shares WHERE link=$1 AND giver<>auth.subject() AND api.friend_allowed(auth.subject(),giver,$2::jsonb) FOR SHARE",
    id,
    audience,
  ),
  stmt(
    `SELECT (p.today-i)::text AS date,round(d.kcal)::float8 AS kcal
    FROM api.friend_links l JOIN api.friend_guards g USING(lo,hi)
    JOIN api.friend_shares s ON s.link=l.id JOIN api.friend_calendars c ON c.publisher=s.giver
    CROSS JOIN LATERAL (SELECT (statement_timestamp() AT TIME ZONE c.zone)::date AS today) p
    CROSS JOIN generate_series(6,0,-1) i
    LEFT JOIN api.friend_days d ON d.publisher=s.giver AND d.local_day=p.today-i
    WHERE l.id=$1 AND s.giver<>auth.subject() AND g.block_lo IS NULL AND g.block_hi IS NULL
      AND api.friend_allowed(l.lo,l.hi,$2::jsonb) AND api.friend_maintenance() ORDER BY i DESC`,
    id,
    audience,
  ),
];

function phrase() {
  const colors = ["amber", "blue", "coral", "green", "gold", "indigo", "pink", "silver"];
  const things = ["leaf", "boat", "kite", "wave", "moon", "fern", "lake", "star"];
  return [colors[randomInt(colors.length)], things[randomInt(things.length)], randomInt(1000, 10000)].join(
    " ",
  );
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
  return async (name: string, payload: unknown, idToken: string, sessionId: string, subject: string) => {
    const access = friendAccess(config, subject);
    if (!Object.hasOwn(friends, name) || !access) return missing;
    const { audience, mode } = access;
    const scope = JSON.stringify(audience);
    // Bind blind one-use claims to the same pilot roster as their issuer.
    const digest = (code: string) =>
      createHash("sha256")
        .update(audience === "all" ? code : JSON.stringify(["pilot", audience, code]))
        .digest("hex");
    const operation = friends[name as FriendOperation];
    const parsed = operation.input.safeParse(payload);
    if (!parsed.success) return reply(400, "invalid");
    const input = parsed.data;
    const stop = "on" in input && !input.on;
    const remove = name === "friend_remove";
    if (
      mode === "revoke" &&
      !stop &&
      !remove &&
      !["friends_list", "friend_block", "friend_invite_cancel", "friend_withdraw"].includes(name)
    )
      return missing;
    if (pending >= 24 && !stop && !remove && name !== "friend_block") return limited;
    if (pending >= 32) return limited;
    pending++;
    const signal = AbortSignal.timeout(8000);
    const ok = (data: unknown) => ({ status: 200, body: operation.output.parse(data) });
    async function tx(statements: Statement[], mode: "default" | "read" | "delete" = "default") {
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
      const { results } = envelope.parse(await readJson(res, 128 * 1024));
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
      if (["friend_invite_create", "friend_request"].includes(name) && !admit(subject)) return limited;
      if (name === "friends_list") {
        const [state] = await tx([list(scope)], "read");
        if (state?.rowCount !== 1) return unavailable;
        const data = friends.friends_list.output.parse(state.rows[0]);
        // These cleanup statements have their own owner-only DELETE
        // policies. They can fail independently of access enforcement.
        await tx(
          [
            stmt("SELECT 1 FROM api.profiles FOR UPDATE"),
            stmt("DELETE FROM api.friend_days"),
            stmt("DELETE FROM api.friend_actions"),
            stmt(
              "DELETE FROM api.friend_calendars WHERE publisher=auth.subject() AND NOT EXISTS (SELECT FROM api.friend_shares WHERE giver=auth.subject())",
            ),
            stmt("DELETE FROM api.friend_invites WHERE expires<=clock_timestamp()"),
          ],
          "delete",
        ).catch(() => {});
        return ok(data);
      }
      if (name === "friend_history" && "id" in input) {
        const [pair, grant, week] = await tx(history(input.id, scope));
        if (!pair?.rowCount || !grant?.rowCount || !week?.rowCount) return missing;
        return ok({ days: week.rows });
      }
      const action = async (kind: string, args: object) => {
        if (!("operation_id" in input)) throw Error();
        const [write] = await tx([
          stmt(
            "INSERT INTO api.friend_actions(op,kind,args) VALUES($1,$2,$3::jsonb)",
            input.operation_id,
            kind,
            JSON.stringify({ ...args, audience }),
          ),
        ]);
        if (write?.rowCount !== 1) throw Error();
      };
      if (name === "friend_invite_create" && "replace" in input) {
        const code = randomBytes(24).toString("base64url");
        const id = randomUUID();
        const expires_at = new Date(Date.now() + 86400000).toISOString();
        await action("invite", {
          id,
          name: input.name,
          replace: input.replace,
          expires_at,
          digest: digest(code),
        });
        return ok({ code, id, expires_at });
      }
      if (name === "friend_request" && "code" in input) {
        const receipt = { id: randomUUID(), phrase: phrase() };
        await action("request", {
          ...receipt,
          name: input.name,
          digest: digest(input.code),
        });
        return ok(receipt);
      }
      if (!("id" in input)) return missing;
      const { id } = input;
      // Version and connection are one-use preconditions even when there is no
      // space for an operation ledger entry. Delete mode only permits SELECT and DELETE.
      const revoke = async (input: { version: string }) => {
        const [, pair, , changed] = await tx(
          [
            stmt("SELECT pg_advisory_xact_lock(693003)"),
            stmt(
              "SELECT version FROM api.friend_links WHERE id=$1 AND api.friend_allowed(lo,hi,$2::jsonb) FOR UPDATE",
              id,
              scope,
            ),
            stmt("SELECT 1 FROM api.profiles FOR UPDATE"),
            stop
              ? stmt(
                  `DELETE FROM api.friend_shares WHERE link=$1 AND giver=auth.subject()
              AND EXISTS(SELECT FROM api.friend_links WHERE id=$1 AND version=$2 AND api.friend_allowed(lo,hi,$3::jsonb))`,
                  id,
                  input.version,
                  scope,
                )
              : stmt(
                  "DELETE FROM api.friend_links WHERE id=$1 AND version=$2 AND api.friend_allowed(lo,hi,$3::jsonb)",
                  id,
                  input.version,
                  scope,
                ),
          ],
          "delete",
        );
        if (!pair?.rowCount) return missing;
        if (changed?.rowCount !== 1) return stale;
        return ok({ ok: true });
      };
      if (name === "friend_preview" || ("on" in input && input.on)) {
        const [view] = await tx(
          [
            stmt(
              `SELECT version,api.friend_preview() AS days
          FROM api.friend_links WHERE id=$1 AND api.friend_allowed(lo,hi,$2::jsonb) AND api.friend_maintenance()`,
              id,
              scope,
            ),
          ],
          "read",
        );
        if (!view?.rowCount) return missing;
        const { version, days } = z
          .strictObject({ version: z.uuid(), days: friends.friend_history.output.shape.days })
          .parse(view.rows[0]);
        const proof = createHmac("sha256", config.SESSION_KEY)
          .update(JSON.stringify(["friend", scope, sessionId, id, version, timezone, days]))
          .digest("hex");
        if (name === "friend_preview") return ok({ days, proof });
        if (!("proof" in input) || proof !== input.proof || input.version !== version) return stale;
        await action("start", { id, version, zone: timezone, days });
      } else if ((stop || remove) && "version" in input) {
        return await revoke({ version: input.version });
      } else if ("decision" in input) {
        await action(input.decision === "block" ? "reject_block" : input.decision, { id });
      } else if (name === "friend_block" && "version" in input) {
        try {
          await action("block", { id, version: input.version });
        } catch (e) {
          if (!(e instanceof Refused && e.status === 429)) throw e;
          // Storage can forbid a new block. End both grants first, but never
          // report the block itself as successful if only removal committed.
          const removed = await revoke({ version: input.version });
          return removed.status === 200 ? reply(409, "removed") : removed;
        }
      } else {
        const kind = {
          friend_unblock: "unblock",
          friend_invite_cancel: "cancel",
          friend_withdraw: "withdraw",
        }[name];
        if (!kind) return missing;
        await action(kind, { id });
      }
      return ok({ ok: true });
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
