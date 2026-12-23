// Synthetic loopback implementation of the gateway contract. Each factory gets
// independent state and validates provider tokens separately from the app.
import express from "express";
import { randomBytes, randomUUID, createHash } from "node:crypto";
import { agent, gatewayBrowser as browser } from "../dist/shared/operations.js";
import { inputLimit, outputLimit } from "../dist/shared/http.js";
import { isGoal, reserved } from "../dist/server/journal.js";

const digest = (text) => createHash("sha256").update(text).digest("hex");
const iso = (time) => new Date(time).toISOString();
const codes = new Map([
  [400, "invalid"],
  [401, "unauthorized"],
  [403, "forbidden"],
  [404, "not_found"],
  [409, "conflict"],
  [413, "too_large"],
  [429, "limited"],
]);
function fail(status, code) {
  throw Object.assign(Error(), { status, code });
}
function utcInstant(value) {
  const fraction = value.match(/\.(\d+)/)?.[1] ?? "";
  const normalized = new Date(value).toISOString();
  return fraction.length > 3 ? normalized.replace("Z", `${fraction.slice(3)}Z`) : normalized;
}
function total(entries) {
  if (!entries.length) return null;
  let sum = 0;
  for (const entry of entries) for (const item of entry.items) sum += Math.round(item.kcal * 1000);
  return sum / 1000;
}

// Date.parse truncates beyond milliseconds. Compare the remaining digits too.
function compare(a, b) {
  const tail = (s) => (s.match(/\.(\d+)/)?.[1] ?? "").padEnd(6, "0").slice(3);
  return (
    Date.parse(b.occurred_at) - Date.parse(a.occurred_at) ||
    Number(tail(b.occurred_at)) - Number(tail(a.occurred_at)) ||
    b.id.localeCompare(a.id)
  );
}

function history(body, timezone, entries) {
  const length = body.week ? 7 : 1;
  const days = Array.from({ length }, (_, i) =>
    iso(Date.parse(body.ending) - (length - 1 - i) * 86400000).slice(0, 10),
  );
  const selected = entries.filter((row) => days.includes(row.day)).sort(compare);
  const cursor = { occurred_at: body.cursor_time, id: body.cursor_id };
  const remaining = body.cursor_id ? selected.filter((row) => compare(row, cursor) > 0) : selected;
  return {
    version: digest(JSON.stringify([timezone, selected])),
    timezone,
    total_kcal: total(selected),
    days: days.map((day) => {
      const rows = selected.filter((row) => row.day === day);
      return { day, total_kcal: total(rows), count: rows.length };
    }),
    meals: remaining.slice(0, 20),
    has_more: remaining.length > 20,
  };
}

export function createGateway({
  clientId, clientSecret, appKey, verifyIdentity, now = Date.now, limits = {}, migrated = true,
}) {
  const app = express();
  const accounts = new Map();
  const grants = new Map();
  // Model the migration's current digest independently of pending requests.
  const refresh = new Map();
  const attempts = [];
  let pending = 0;

  function pair(key, name, time) {
    if (grants.has(key)) fail(409);
    while (attempts.length && attempts[0] <= time - 60000) attempts.shift();
    if (attempts.length >= 60 || grants.size >= 1000) fail(429);
    attempts.push(time);
    const rotation = migrated && /^MR2:([a-f0-9]{10}):([a-f0-9]{64})$/.exec(name);
    if (rotation && key.startsWith(rotation[1])) {
      const grant = refresh.get(key);
      const next = rotation[2];
      if (!grant || refresh.has(next)) fail(409);
      refresh.delete(key);
      refresh.set(next, grant);
      grant.current = next;
    }
    let code;
    do {
      code = randomBytes(6).toString("hex").toUpperCase();
    } while ([...grants.values()].some((grant) => grant.code === code));
    const expires = time + 5 * 60000;
    grants.set(key, { key, code, name, expires });
    return { request_code: code, expires_at: iso(expires) };
  }

  // There is no await between admission and completion of an operation. A
  // revoke can run before or after a save, never between its write and receipt.
  function operate(op, body, owner, token) {
    const time = now();
    // As on the deployed gateway, a pending token is unique only until pruning.
    for (const [key, grant] of grants)
      if (!grant.owner && (grant.canceled || grant.expires <= time)) grants.delete(key);
    if (token) {
      const key = digest(token);
      if (op === "agent_request_access") return pair(key, body.client_name, time);
      const grant = grants.get(key);
      if (!grant || grant.expires <= time || grant.revoked !== undefined || grant.canceled) fail(401);
      owner = grant.owner;
      if (op === "agent_status") {
        const expires_at = iso(grant.expires);
        return owner
          ? { status: "connected", expires_at, timezone: accounts.get(owner).timezone }
          : { status: "pending", expires_at };
      }
      if (!owner) fail(401);
    }

    const account = accounts.get(owner);
    if (op === "profile_get") return { timezone: account?.timezone ?? null };
    if (op === "profile_set") {
      const { timezone } = body;
      if (account) account.timezone = timezone;
      else {
        if (accounts.size >= (limits.accounts ?? 2)) fail(409, "full");
        accounts.set(owner, { timezone, meals: new Map(), receipts: new Map(), created: [] });
      }
      return { timezone };
    }
    if (!account) fail(409, "profile_required");
    const { timezone, meals, receipts, created } = account;
    const date = new Intl.DateTimeFormat("en-CA", {
      timeZone: timezone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    function entry(row) {
      return { ...row, total_kcal: total([row]), day: date.format(new Date(row.occurred_at)) };
    }
    function save(meal, id = randomUUID(), revision = 1) {
      // Mirror the deployed schema's record type and partial unique index.
      const previous = meals.get(id);
      const wasGoal = previous && isGoal(entry(previous));
      if (reserved(meal)) {
        if (token || (previous && !wasGoal)) fail(403);
        if (!isGoal(entry(meal))) fail(400);
        if (!previous && [...meals.values()].some(row => isGoal(entry(row)))) fail(409);
      } else if (wasGoal) fail(400);
      if (revision === 1) {
        while (created.length && created[0] <= time - 86400000) created.shift();
        if (
          created.length >= (limits.daily ?? 100) ||
          meals.size >= (limits.meals ?? 20000) ||
          limits.storageFull
        ) fail(429);
        created.push(time);
      }
      const row = { ...meal, occurred_at: utcInstant(meal.occurred_at), notes: meal.notes ?? "", id, revision };
      meals.set(id, row);
      return row;
    }
    switch (op) {
      case "meal_create":
        return entry(save(body.meal));
      case "meal_get":
      case "meal_update":
      case "meal_delete": {
        const row = meals.get(body.id);
        if (!row) fail(404);
        if (op === "meal_get") return entry(row);
        if (body.revision !== row.revision) fail(409);
        if (op === "meal_update") return entry(save(body.meal, row.id, row.revision + 1));
        meals.delete(row.id);
        return { ok: true };
      }
      case "history":
      case "agent_history":
        return history(body, timezone, [...meals.values()].map(entry));
      case "connection_request": {
        const grant = [...grants.values()].find((g) => g.code === body.code);
        if (!grant || grant.owner || grant.canceled) fail(404);
        if (body.decision === "approve") {
          const approval = migrated && /^M2:([a-f0-9]{10}):([a-f0-9]{64}):(.+)$/.exec(grant.name);
          if (approval && grant.key.startsWith(approval[1])) {
            if (refresh.has(approval[2])) fail(409);
            grant.name = approval[3];
            grant.current = approval[2];
            refresh.set(grant.current, grant);
            grant.expires = Date.parse("9999-12-31T23:59:59.000Z");
          } else {
            grant.expires = time + 86400000;
          }
          grant.owner = owner;
          grant.approved = time;
        } else if (body.decision === "cancel") grant.canceled = true;
        return { request_code: grant.code, client_name: grant.name, expires_at: iso(grant.expires) };
      }
      case "grants_list": {
        const inactive = (g) => Number(g.revoked !== undefined || g.expires <= time);
        return {
          grants: [...grants.values()]
            .filter((g) => g.owner === owner)
            .sort((a, b) => inactive(a) - inactive(b) || b.approved - a.approved)
            .slice(0, 50)
            .map((g) => ({
              request_code: g.code,
              client_name: g.name,
              approved_at: iso(g.approved),
              expires_at: iso(g.expires),
              revoked_at: g.revoked === undefined ? null : iso(g.revoked),
            })),
        };
      }
      case "revoke_access": {
        const grant = [...grants.values()].find((g) => g.code === body.code && g.owner === owner);
        if (!grant) fail(404);
        grant.revoked ??= time;
        if (grant.current) refresh.delete(grant.current);
        delete grant.current;
        return { ok: true };
      }
      case "agent_save":
      case "agent_operation_status": {
        const { operation_id } = body;
        const old = receipts.get(operation_id);
        if (op === "agent_operation_status") return old?.receipt ?? { status: "unknown", operation_id };
        // Schema parsing orders fields and trims strings before hashing.
        const hash = digest(JSON.stringify({ ...body.meal, notes: body.meal.notes ?? "" }));
        if (old) {
          if (old.hash !== hash) fail(409);
          return old.receipt;
        }
        const meal_id = save(body.meal).id;
        const receipt = { status: "saved", operation_id, meal_id, saved_at: iso(time) };
        receipts.set(operation_id, { hash, receipt });
        return receipt;
      }
      default:
        fail(404);
    }
  }

  app.disable("x-powered-by");
  app.use((req, res, next) => {
    res.set("Cache-Control", "no-store");
    if (pending >= 100) fail(429);
    pending++;
    res.once("close", () => pending--);
    if (
      !clientId ||
      !clientSecret ||
      !appKey ||
      req.headers.cookie ||
      req.get("CF-Access-Client-Id") !== clientId ||
      req.get("CF-Access-Client-Secret") !== clientSecret ||
      req.get("X-App-Key") !== appKey
    )
      fail(403);
    next();
  });
  app.use(express.json({ limit: inputLimit, inflate: false }));
  app.post("/v1/calorie-tracker/:operation", async (req, res) => {
    if (!req.is("application/json")) fail(400);
    const op = req.params.operation;
    const token = req.get("X-Agent-Token");
    const auth = req.get("Authorization");
    let owner;
    if (Object.hasOwn(agent, op)) {
      if (Object.hasOwn(req.headers, "authorization") || !token || !/^[a-f0-9]{64}$/.test(token)) fail(401);
    } else if (Object.hasOwn(browser, op)) {
      if (Object.hasOwn(req.headers, "x-agent-token") || !auth?.startsWith("Bearer ")) fail(401);
      try {
        const { iss, sub } = await verifyIdentity(auth.slice(7));
        if (typeof iss !== "string" || !iss || typeof sub !== "string" || !sub) fail(401);
        owner = JSON.stringify([iss, sub]);
      } catch {
        fail(401);
      }
    } else fail(404);
    const input = (token ? agent : browser)[op].input.safeParse(req.body);
    if (!input.success) fail(400);
    const result = JSON.stringify(operate(op, input.data, owner, token));
    if (Buffer.byteLength(result) > outputLimit) fail(413);
    res.type("json").send(result);
  });
  app.use((err, _req, res, _next) => {
    const status = codes.has(err.status) ? err.status : 500;
    const error =
      status === 409 && (err.code === "profile_required" || err.code === "full")
        ? err.code
        : codes.get(status) ?? "unavailable";
    res.status(status).json({ error });
  });
  return app;
}
