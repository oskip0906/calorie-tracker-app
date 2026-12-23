import { createHash } from "node:crypto";

// The fixed gateway accepts only a name and requires a timestamp. The app
// migration interprets these reserved names and strips the prefix on approval.
const fingerprint = (secret: string) => createHash("sha256").update(secret).digest("hex");
const tag = (secret: string) => fingerprint(secret).slice(0, 10);
export const reserved = (name: string) => /^(M2|MR2):/.test(name);
export const approvalName = (token: string, first: string, name: string) =>
  `M2:${tag(token)}:${fingerprint(first)}:${name}`;
export const rotationName = (current: string, next: string) =>
  `MR2:${tag(current)}:${fingerprint(next)}`;

// An unmigrated gateway retains the internal name on its finite grant.
export function displayName(stored: string) {
  const name = stored.replace(/^M2:[0-9a-f]{10}:[0-9a-f]{64}:/, "");
  return !name || reserved(name) ? "MCP client" : name;
}

export function expiry(timestamp: string) {
  return timestamp === "9999-12-31T23:59:59.000Z" ? null : timestamp;
}
