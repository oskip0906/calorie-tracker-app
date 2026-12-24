import { createHash } from "node:crypto";
import type { createGatewayClient } from "./gateway.js";
import { agent, browser, gatewayBrowser } from "../shared/operations.js";
import type { Entry, Meal, Period } from "../shared/meal.js";
import type { Goal } from "../shared/goal.js";

type Gateway = ReturnType<typeof createGatewayClient>;
type Credential = Parameters<Gateway>[2];
type Reply = Awaited<ReturnType<Gateway>>;
const label = "__tracker_daily_goal_v1__";
const occurred_at = "2199-01-02T00:00:00.000Z";
const item = { food: "Daily goal", portion: "setting", kcal: 0 };
const invalid = { status: 400, body: { error: "invalid" } };
const conflict = { status: 409, body: { error: "conflict" } };
const unavailable = { status: 502, body: { error: "unavailable" } };

export function reserved(meal: Meal) {
  return meal.label.trim() === label;
}

export function isGoal(row: Entry) {
  const food = row.items[0];
  // The gateway can normalize UTC offsets and trailing zeros. Date.parse alone
  // would also accept a different instant within the first millisecond.
  return (
    row.label === label &&
    Date.parse(row.occurred_at) === Date.parse(occurred_at) &&
    !/\.\d*[1-9]/.test(row.occurred_at) &&
    /^[1-9]\d{0,8}$/.test(row.notes ?? "") &&
    row.total_kcal === 0 &&
    row.items.length === 1 &&
    food?.food === item.food &&
    food.portion === item.portion &&
    food.kcal === 0
  );
}

function setting(row?: Entry): Goal {
  if (!row) return { kcal: null, version: null };
  // Include identity as well as revision to detect clear/recreate across tabs.
  const version = createHash("sha256")
    .update(row.id + ":" + row.revision)
    .digest("hex");
  return { kcal: Number(row.notes), version };
}

function visible(row: Entry) {
  // Preserve a legacy meal that happened to use the reserved name.
  return reserved(row) ? { ...row, label: "Meal" } : row;
}

export function journalAdapter(gateway: Gateway): Gateway {
  async function find(credential: Credential, signal?: AbortSignal): Promise<{ row?: Entry } | { error: Reply }> {
    const name = "agentToken" in credential ? "agent_history" : "history";
    let last: Entry | undefined;
    let version: string | undefined;
    // Bound even a non-advancing gateway by the journal's account capacity.
    for (let page = 0; page < 1000; page++) {
      const reply = await gateway(
        name,
        {
          ending: "2199-01-04",
          week: true,
          cursor_time: last?.occurred_at ?? null,
          cursor_id: last?.id ?? null,
        },
        credential,
        signal,
      );
      if (reply.status !== 200) return { error: reply };
      const data = reply.body as Period;
      if (version && version !== data.version) return { error: conflict };
      version = data.version;
      const row = data.meals.find(isGoal);
      if (row) return { row };
      if (!data.has_more) return {};
      const next = data.meals.at(-1);
      if (!next || next.id === last?.id) return { error: unavailable };
      last = next;
      if (Date.parse(last.occurred_at) < Date.parse(occurred_at)) return {};
    }
    return { error: unavailable };
  }

  async function history(name: string, input: unknown, credential: Credential, signal?: AbortSignal) {
    const reply = await gateway(name, input, credential, signal);
    if (reply.status !== 200) return reply;
    const data = reply.body as Period;
    let row = data.meals.find(isGoal);
    // Page counts are for the entire period. A setting on another page
    // still contributes to the count on this one.
    if (!row && data.days.some((d) => d.count && (d.day === "2199-01-01" || d.day === "2199-01-02"))) {
      const found = await find(credential, signal);
      if ("error" in found) return found.error;
      row = found.row;
    }
    const days = data.days.map((d) =>
      d.day !== row?.day
        ? d
        : {
            ...d,
            count: d.count - 1,
            total_kcal: d.count === 1 ? null : d.total_kcal,
          },
    );
    const meals = data.meals.filter((m) => !isGoal(m)).map(visible);
    let has_more = data.has_more;
    // A final page containing only the setting must not produce an empty
    // "Load more" step. Keep cursors on the last visible meal.
    if (row && has_more && meals.length === data.meals.length && days.some((d) => d.day === row.day)) {
      const last = meals.at(-1);
      if (!last) return unavailable;
      const next = await gateway(
        name,
        {
          ...gatewayBrowser.history.input.parse(input),
          cursor_time: last.occurred_at,
          cursor_id: last.id,
        },
        credential,
        signal,
      );
      if (next.status !== 200) return next;
      const page = next.body as Period;
      if (page.version !== data.version) return conflict;
      has_more = page.has_more || page.meals.some((m) => !isGoal(m));
    }
    return {
      status: 200,
      body: {
        ...data,
        days,
        meals,
        has_more,
        total_kcal: days.some((d) => d.count) ? data.total_kcal : null,
      },
    };
  }

  return async (name, input, credential, signal) => {
    if (name === "goal_get" || (name === "goal_set" && "idToken" in credential)) {
      const check = browser[name].input.safeParse(input);
      if (!check.success) return invalid;
      const found = await find(credential, signal);
      if ("error" in found) return found.error;
      const row = found.row;
      const current = setting(row);
      if (!("kcal" in check.data)) return { status: 200, body: current };
      const { kcal, version } = check.data;
      if (version !== current.version) return conflict;
      if (current.kcal === kcal) return { status: 200, body: current };
      const ref = row && { id: row.id, revision: row.revision };
      if (kcal === null) {
        const reply = await gateway("meal_delete", ref, credential);
        return reply.status === 200 ? { status: 200, body: setting() } : reply;
      }
      const meal = { label, occurred_at, notes: String(kcal), items: [item] };
      const reply = await gateway(ref ? "meal_update" : "meal_create", { ...ref, meal }, credential);
      if (reply.status !== 200) return reply;
      const saved = reply.body as Entry;
      if (!isGoal(saved) || saved.notes !== meal.notes) return unavailable;
      return { status: 200, body: setting(saved) };
    }
    if (name === "history" || name === "agent_history") return history(name, input, credential, signal);
    if (name === "agent_save" && "agentToken" in credential) {
      const check = agent.agent_save.input.safeParse(input);
      if (!check.success || reserved(check.data.meal)) return invalid;
    }
    if (
      "idToken" in credential &&
      (name === "meal_get" || name === "meal_create" || name === "meal_update" || name === "meal_delete")
    ) {
      const check = browser[name].input.safeParse(input);
      if (!check.success || ("meal" in check.data && reserved(check.data.meal))) return invalid;
      if ("id" in check.data) {
        const reply = await gateway("meal_get", { id: check.data.id }, credential);
        if (reply.status !== 200) return reply;
        const row = reply.body as Entry;
        if (isGoal(row)) return { status: 404, body: { error: "not_found" } };
        if (name === "meal_get") return { status: 200, body: visible(row) };
      }
    }
    return gateway(name, input, credential);
  };
}
