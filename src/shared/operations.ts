import { friends } from "./friends.js";
import { z } from "zod";
import { instant, mealSchema, plain } from "./validation.js";

// Both directions are allowlisted. In particular a gateway error, an owner field
// or a grant digest must never be relayed to either client.
const empty = z.strictObject({});
const ok = z.strictObject({ ok: z.literal(true) });
const id = z.uuid();
const code = z.string().regex(/^[A-F0-9]{12}$/);
const revision = z.int().positive();
const timezone = z
  .string()
  .max(100)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat("en", { timeZone: zone });
      return zone === "UTC" || zone.includes("/");
    } catch {
      return false;
    }
  });
const profile = z.strictObject({ timezone });
const total = z.number().nonnegative();
const entry = mealSchema.extend({ id, revision, total_kcal: total, day: z.iso.date() });
const day = z.strictObject({ day: z.iso.date(), total_kcal: total.nullable(), count: z.int().nonnegative() });
const history = {
  input: z
    .strictObject({
      ending: z.iso.date(),
      week: z.boolean(),
      cursor_time: instant.nullable(),
      cursor_id: id.nullable(),
    })
    .refine((p) => (p.cursor_time === null) === (p.cursor_id === null)),
  output: z.strictObject({
    version: z.string().min(1),
    timezone,
    total_kcal: total.nullable(),
    days: z.array(day).min(1).max(7),
    meals: z.array(entry).max(20),
    has_more: z.boolean(),
  }),
};
const reference = z.strictObject({ request_code: code, expires_at: instant });
const request = reference.extend({ client_name: plain() });
const grant = request.extend({ approved_at: instant, revoked_at: instant.nullable() });
const operation = z.strictObject({ operation_id: id });
const receipt = operation.extend({ status: z.literal("saved"), meal_id: id, saved_at: instant });

export type Operation = { input: z.ZodType; output: z.ZodType };

const journal = {
  profile_get: { input: empty, output: z.strictObject({ timezone: timezone.nullable() }) },
  profile_set: { input: profile, output: profile },
  meal_create: { input: z.strictObject({ meal: mealSchema }), output: entry },
  meal_get: { input: z.strictObject({ id }), output: entry },
  meal_update: { input: z.strictObject({ id, revision, meal: mealSchema }), output: entry },
  meal_delete: { input: z.strictObject({ id, revision }), output: ok },
  history,
};

// The gateway's grant references never cross the browser boundary.
export const gatewayBrowser = {
  ...journal,
  connection_request: {
    input: z.strictObject({ code, decision: z.enum(["review", "approve", "cancel"]) }),
    output: request,
  },
  grants_list: { input: empty, output: z.strictObject({ grants: z.array(grant).max(50) }) },
  revoke_access: { input: z.strictObject({ code }), output: ok },
} satisfies Record<string, Operation>;

const opaque = z.string().min(1).max(8192);
const goal = z.strictObject({
  kcal: z.int().positive().max(999999999).nullable(),
  version: z.string().regex(/^[a-f0-9]{64}$/).nullable(),
});
const ticket = z.strictObject({ ticket: opaque });
const redirect = z.strictObject({ redirect_uri: z.string() });
export const browser = {
  ...friends,
  ...journal,
  goal_get: { input: empty, output: goal },
  goal_set: { input: goal, output: goal },
  consent_review: {
    input: ticket,
    output: redirect.extend({ client_name: plain(), expires_at: instant, ongoing: z.boolean() }),
  },
  consent_decide: {
    input: ticket.extend({ decision: z.enum(["approve", "approve_ongoing", "cancel"]) }),
    output: redirect,
  },
  grants_list: {
    input: empty,
    output: z.strictObject({
      grants: z.array(grant.omit({ request_code: true }).extend({
        id: opaque,
        connection_id: opaque,
        expires_at: instant.nullable(),
      })),
    }),
  },
  revoke_access: { input: z.strictObject({ id: opaque }), output: ok },
} satisfies Record<string, Operation>;

export const agent = {
  agent_request_access: { input: z.strictObject({ client_name: plain() }), output: reference },
  agent_status: {
    input: empty,
    output: z.discriminatedUnion("status", [
      z.strictObject({ status: z.literal("pending"), expires_at: instant }),
      z.strictObject({ status: z.literal("connected"), expires_at: instant, timezone }),
    ]),
  },
  agent_history: history,
  agent_save: { input: operation.extend({ meal: mealSchema }), output: receipt },
  agent_operation_status: {
    input: operation,
    output: z.union([receipt, operation.extend({ status: z.literal("unknown") })]),
  },
} satisfies Record<string, Operation>;
