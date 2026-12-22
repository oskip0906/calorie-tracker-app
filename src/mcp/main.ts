import { randomBytes, randomUUID } from "node:crypto";
import { Server } from "@modelcontextprotocol/sdk/server/index.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  CallToolRequestSchema,
  ErrorCode,
  ListToolsRequestSchema,
  McpError,
  type Tool,
} from "@modelcontextprotocol/sdk/types.js";
import { inputLimit, readJson } from "../shared/http.js";
import { agent } from "../shared/operations.js";
import { z } from "zod";
import { instant, mealSchema, plain } from "../shared/validation.js";
import { estimate, timestamp, total, type Meal, type Period } from "../shared/meal.js";
import { readToken, storeToken } from "./grant.js";

const server = new Server({ name: "calorie-tracker", version: "1.0.0" }, { capabilities: { tools: {} } });
const configured = process.env.CALORIE_TRACKER_URL || "http://127.0.0.1:3000";
const parsed = URL.canParse(configured) ? new URL(configured) : undefined;
if (
  !parsed ||
  (configured !== parsed.origin && configured !== parsed.origin + "/") ||
  (parsed.protocol !== "https:" &&
    !(parsed.protocol === "http:" && ["127.0.0.1", "[::1]"].includes(parsed.hostname)))
)
  throw Error("CALORIE_TRACKER_URL must be an HTTPS origin or HTTP literal loopback origin");
const url = parsed.origin;
let token = await readToken(url);
let draft: { id: string; meal: Meal; summary: string; accepted: boolean; unknown: boolean } | undefined;
let busy = false;
const query = z.strictObject({
  date: z.iso.date(),
  cursor: z.strictObject({ occurred_at: instant, id: z.uuid() }).optional(),
});
const tools = {
  connect: [
    "Request five-minute approval in Connections. Replaces this adapter's local connection.",
    z.strictObject({ client_name: plain() }),
  ],
  connection_status: ["Check approval, expiry and the account time zone.", z.strictObject({})],
  preview_meal: [
    "Replace the draft. Supply text, explicit kcal for each portion and an ISO timestamp with UTC offset. No photos, URLs or separate totals. Show every item and the full preview to the person.",
    mealSchema,
  ],
  save_meal: [
    "Only after explicit human confirmation of the latest complete preview, save exactly that draft. If uncertain check operation_status first.",
    z.strictObject({ draft_id: z.uuid() }),
  ],
  operation_status: [
    "Check the original operation using its draft ID. A past receipt does not restore a deleted entry.",
    z.strictObject({ operation_id: z.uuid() }),
  ],
  get_day: ["Read one local date. For another page pass next_cursor as cursor.", query],
  get_history: [
    "Read seven local days ending on date, with complete totals. For another page pass next_cursor as cursor.",
    query,
  ],
} as const;
server.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: Object.entries(tools).map(([name, [description, schema]]) => ({
    name,
    description,
    inputSchema: z.toJSONSchema(schema, { io: "input" }) as Tool["inputSchema"],
  })),
}));

function result(value: unknown, isError = false) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value) }], isError };
}
class Rejected extends Error {}
class SaveLimited extends Error {}
async function call<K extends keyof typeof agent>(
  name: K,
  args: z.input<(typeof agent)[K]["input"]>,
  grant = token,
): Promise<z.output<(typeof agent)[K]["output"]>> {
  const body = JSON.stringify(args);
  if (Buffer.byteLength(body) > inputLimit) throw new Rejected("Request too large.");
  const response = await fetch(`${url}/api/agent/${name}`, {
    method: "POST",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
    headers: { "Content-Type": "application/json", "X-Agent-Token": grant ?? "" },
    body,
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    if (name === "agent_save" && response.status === 429) throw new SaveLimited();
    if (response.status >= 400 && response.status < 500 && response.status !== 408 && response.status !== 429)
      throw new Rejected(
        response.status === 409 ? "Operation conflict" : "Request rejected. Check access and meal details.",
      );
    throw Error();
  }
  const result = agent[name].output.parse(await readJson(response));
  if ("operation_id" in result && (!("operation_id" in args) || result.operation_id !== args.operation_id))
    throw Error();
  return result as z.output<(typeof agent)[K]["output"]>;
}
function summary(meal: Meal, zone: string) {
  return [
    meal.label,
    timestamp(meal.occurred_at, zone),
    ...meal.items.map((i) => i.food + " · " + i.portion + " · " + estimate(i.kcal)),
    "Notes: " + (meal.notes || "None"),
    "Estimated total: " + estimate(total(meal)),
  ].join("\n");
}
async function run(name: keyof typeof tools, input: unknown, signal: AbortSignal) {
  if (name === "connect") {
    const next = randomBytes(32).toString("hex");
    const request = await call("agent_request_access", tools.connect[1].parse(input), next);
    await storeToken(url, next);
    token = next;
    draft = undefined;
    return result({ ...request, link: `${url}/#connections/${request.request_code}` });
  }
  if (!token) return result("Use connect first.", true);
  if (name === "operation_status") {
    const args = tools.operation_status[1].parse(input);
    const receipt = await call("agent_operation_status", args);
    if (draft?.id === args.operation_id) draft.unknown = false;
    return result(receipt);
  }
  if (name === "get_day" || name === "get_history") {
    const { date, cursor } = query.parse(input);
    const data: Period = await call("agent_history", {
      ending: date,
      week: name === "get_history",
      cursor_time: cursor?.occurred_at ?? null,
      cursor_id: cursor?.id ?? null,
    });
    const last = data.meals.at(-1);
    return result({
      ...data,
      estimates: "All kcal values are approximate. Round only for display.",
      next_cursor: last && data.has_more ? { occurred_at: last.occurred_at, id: last.id } : null,
    });
  }
  const status = await call("agent_status", {});
  if (name === "connection_status") return result(status);
  if (status.status !== "connected" || !status.timezone) return result("Approval required.", true);
  if (draft?.unknown)
    return result({ operation_id: draft.id, message: "Check operation_status first." }, true);
  if (name === "preview_meal") {
    const meal = mealSchema.parse(input);
    draft = {
      id: randomUUID(),
      meal,
      summary: summary(meal, status.timezone),
      accepted: false,
      unknown: false,
    };
    return result({ draft_id: draft.id, meal, preview: draft.summary, total_kcal: total(meal) });
  }
  if (!draft || tools.save_meal[1].parse(input).draft_id !== draft.id)
    return result("Preview this meal again.", true);
  const current = draft;
  const elicitation = server.getClientCapabilities()?.elicitation;
  if (!current.accepted && elicitation) {
    if ("url" in elicitation && !("form" in elicitation)) {
      return result("Use a client supporting form confirmation to save this draft.", true);
    }
    try {
      const response = await server.elicitInput(
        {
          message: current.summary + "\nConfirm and save this meal?",
          requestedSchema: {
            type: "object",
            properties: { confirm: { type: "boolean", title: "Confirm and save" } },
            required: ["confirm"],
          },
        },
        { timeout: 5 * 60_000, signal },
      );
      // The answer and cancellation can arrive in the same stdio read.
      signal.throwIfAborted();
      if (response.action !== "accept" || response.content?.confirm !== true) {
        draft = undefined;
        return result("Canceled. Nothing saved.");
      }
    } catch (error) {
      if (error instanceof McpError && error.code === ErrorCode.RequestTimeout)
        return result("Confirmation timed out. Nothing was saved. Try saving the same draft again.", true);
      throw error;
    }
  }
  current.accepted = true;
  try {
    const receipt = await call("agent_save", { operation_id: current.id, meal: current.meal });
    return result({ ...receipt, preview: current.summary, message: "Refresh Today to see saved meals." });
  } catch (error) {
    if (error instanceof Rejected) throw error;
    current.unknown = true;
    const message =
      error instanceof SaveLimited
        ? "Save unconfirmed (429). A request, meal or storage limit may apply. Check operation_status before retrying."
        : "Save outcome unknown. Check operation_status before retrying.";
    return result({ message, operation_id: current.id }, true);
  }
}
server.setRequestHandler(CallToolRequestSchema, async ({ params }, { signal }) => {
  if (busy) return result("Wait for the pending action.", true);
  if (!Object.hasOwn(tools, params.name)) return result("Unknown tool.", true);
  busy = true;
  try {
    const name = params.name as keyof typeof tools;
    if (name === "preview_meal" && !draft?.unknown) draft = undefined;
    if (!tools[name][1].safeParse(params.arguments ?? {}).success)
      return result("Invalid arguments. Check required fields, explicit offset, portions and kcal.", true);
    return await run(name, params.arguments ?? {}, signal);
  } catch (error) {
    return result(
      error instanceof Rejected ? error.message : "Unavailable. Check the connection and try again.",
      true,
    );
  } finally {
    busy = false;
  }
});
await server.connect(new StdioServerTransport());
