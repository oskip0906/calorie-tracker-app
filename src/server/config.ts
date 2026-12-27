import { z } from "zod";

const value = z
  .string()
  .min(1)
  .regex(/^[\x21-\x7e]+$/);
const environment = z.object({
  APP_ORIGIN: value,
  FRIENDS_MODE: z.enum(["off", "pilot", "pilot-revoke", "revoke", "on"]).optional(),
  FRIENDS_PILOT_HASHES: z.string().optional(),
  OIDC_ISSUER: value,
  OIDC_CLIENT_ID: value,
  OIDC_CLIENT_SECRET: value.or(z.literal("")).optional(),
  OIDC_CLIENT_AUTH: z
    .enum(["client_secret_basic", "client_secret_post", "none"])
    .default("client_secret_basic"),
  SESSION_KEY: z.string().regex(/^[0-9a-f]{64}$/),
  GATEWAY_ORIGIN: value,
  CF_ACCESS_CLIENT_ID: value,
  CF_ACCESS_CLIENT_SECRET: value,
  APP_KEY: value,
});

// Only the local harness opts in to HTTP, and only on the IPv4 loopback interface.
export function settings(env: NodeJS.ProcessEnv, local = false) {
  const result = environment.safeParse(env);
  if (!result.success) throw Error("Missing or invalid app configuration.");
  const config = result.data;
  if (config.OIDC_CLIENT_AUTH !== "none" && !config.OIDC_CLIENT_SECRET)
    throw Error("Missing OIDC client secret.");
  for (const field of ["APP_ORIGIN", "GATEWAY_ORIGIN", "OIDC_ISSUER"] as const) {
    const raw = config[field];
    const url = URL.canParse(raw) ? new URL(raw) : undefined;
    if (
      !url ||
      url.username ||
      url.password ||
      url.search ||
      url.hash ||
      (local
        ? !["http:", "https:"].includes(url.protocol) || url.hostname !== "127.0.0.1"
        : url.protocol !== "https:") ||
      (raw !== url.origin && !(field === "OIDC_ISSUER" && raw === url.href && !/[?#]/.test(raw)))
    )
      throw Error("Invalid URL for " + field);
  }
  return config;
}

export type Settings = ReturnType<typeof settings>;
