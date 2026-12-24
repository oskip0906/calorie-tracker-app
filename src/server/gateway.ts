import type { Settings } from "./config.js";
import { agent, gatewayBrowser, type Operation } from "../shared/operations.js";
import { inputLimit, profileFull, readJson } from "../shared/http.js";

type Credential = { idToken: string } | { agentToken: string };
type Reply = { status: number; body: unknown };

const failures = new Map([
  [400, "invalid"],
  [401, "unauthorized"],
  [403, "forbidden"],
  [404, "not_found"],
  [409, "conflict"],
  [413, "too_large"],
  [429, "limited"],
]);
function rejected(status: number): Reply {
  const error = failures.get(status);
  return error ? { status, body: { error } } : { status: 502, body: { error: "unavailable" } };
}

export function createGatewayClient(config: Settings) {
  let pending = 0;
  return async (name: string, payload: unknown, credential: Credential, signal?: AbortSignal): Promise<Reply> => {
    const operations: Record<string, Operation> = "idToken" in credential ? gatewayBrowser : agent;
    if (!Object.hasOwn(operations, name)) return rejected(404);
    const operation = operations[name]!;
    const input = operation.input.safeParse(payload);
    if (!input.success) return rejected(400);
    const body = JSON.stringify(input.data);
    if (Buffer.byteLength(body) > inputLimit) return rejected(413);
    if (pending >= 32) return rejected(429);

    pending++;
    try {
      const response = await fetch(config.GATEWAY_ORIGIN + "/v1/calorie-tracker/" + name, {
        method: "POST",
        redirect: "error",
        cache: "no-store",
        signal: signal ?? AbortSignal.timeout(8000),
        headers: {
          "Content-Type": "application/json",
          "CF-Access-Client-Id": config.CF_ACCESS_CLIENT_ID,
          "CF-Access-Client-Secret": config.CF_ACCESS_CLIENT_SECRET,
          "X-App-Key": config.APP_KEY,
          ...("idToken" in credential
            ? { Authorization: "Bearer " + credential.idToken }
            : { "X-Agent-Token": credential.agentToken }),
        },
        body,
      });
      if (response.status !== 200) {
        if (name === "profile_set" && response.status === 409) {
          return (await profileFull(response)) ? { status: 409, body: { error: "full" } } : rejected(409);
        }
        await response.body?.cancel();
        return rejected(response.status);
      }
      return { status: 200, body: operation.output.parse(await readJson(response)) };
    } catch {
      return rejected(502);
    } finally {
      pending--;
    }
  };
}
