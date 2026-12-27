import { createHash } from "node:crypto";
import type { Settings } from "./config.js";

// Hash the same issuer/subject pair that Hub signs into auth.subject().
// Only the verified session supplies the subject. No email or client selector.
export function friendAccess(config: Settings, subject: string) {
  const mode = config.FRIENDS_MODE;
  if (mode === "on" || mode === "revoke") return { mode, audience: "all" as const };
  if ((mode !== "pilot" && mode !== "pilot-revoke") || !subject) return;
  const hashes = config.FRIENDS_PILOT_HASHES?.split(",");
  if (!hashes || hashes.length > 100 || !hashes.every((hash) => /^[a-f0-9]{64}$/.test(hash))) return;
  const audience = [...new Set(hashes)].sort();
  const member = createHash("sha256")
    .update(JSON.stringify([config.OIDC_ISSUER, subject]))
    .digest("hex");
  if (audience.length < 2 || !audience.includes(member)) return;
  return { mode: mode === "pilot" ? ("on" as const) : ("revoke" as const), audience };
}
