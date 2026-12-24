import { createHash, createHmac, timingSafeEqual } from "node:crypto";
import { deflateRawSync, inflateRawSync } from "node:zlib";
import { jwtVerify } from "jose";
import { z } from "zod";
import { inputLimit } from "../shared/http.js";
import type { Meal } from "../shared/meal.js";
import { agent } from "../shared/operations.js";

const lifetime = 300;
const now = () => Math.floor(Date.now() / 1000);

function signature(token: string, body: Buffer) {
  return createHmac("sha256", token).update("calorie-tracker:mcp:draft:v2\0").update(body).digest();
}

// A new server can handle each request. Carry the exact validated fields in the
// signed ID, omitting repeated JSON keys and the display-only time zone.
export function signDraft(token: string, operationId: string, meal: Meal) {
  const items = meal.items.map(({ food, portion, kcal }) => [food, portion, kcal]);
  const fields = [now(), operationId, meal.label, meal.occurred_at, items, meal.notes];
  const body = deflateRawSync(JSON.stringify(fields));
  return "2." + Buffer.concat([signature(token, body), body]).toString("base64url");
}

export async function readDraft(token: string, id: string) {
  if (!id.startsWith("2.")) {
    // Pre-deployment previews remain usable until their original expiry.
    const key = createHash("sha256").update("calorie-tracker:mcp:draft:v1\0").update(token).digest();
    const { payload } = await jwtVerify(id, key, {
      algorithms: ["HS256"],
      requiredClaims: ["exp", "iat"],
      maxTokenAge: lifetime,
    });
    z.string().max(100).parse(payload.timezone);
    return agent.agent_save.input.parse({ meal: payload.meal, operation_id: payload.operation_id });
  }
  const bytes = Buffer.from(id.slice(2), "base64url");
  const body = bytes.subarray(32);
  // Authenticate before decompressing, and reject noncanonical encodings.
  if (!body.length || bytes.toString("base64url") !== id.slice(2)) throw Error();
  if (!timingSafeEqual(bytes.subarray(0, 32), signature(token, body))) throw Error();
  const [issued, operation_id, label, occurred_at, rows, notes] = JSON.parse(
    inflateRawSync(body, { maxOutputLength: inputLimit }).toString(),
  );
  const age = now() - z.int().parse(issued);
  if (age < 0 || age >= lifetime) throw Error();
  const items = rows.map(([food, portion, kcal]: unknown[]) => ({ food, portion, kcal }));
  return agent.agent_save.input.parse({
    operation_id,
    meal: { label, occurred_at, items, ...(notes === null ? {} : { notes }) },
  });
}
