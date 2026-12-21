import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { loadEnvFile } from "node:process";
import { z } from "zod";

const file = fileURLToPath(new URL("../../.env.local", import.meta.url));
if (existsSync(file)) loadEnvFile(file);

export const host = "127.0.0.1";
export const port = z.coerce
  .number()
  .int()
  .min(1)
  .max(65535)
  .parse(process.env.PORT ?? 3000);
export function config() {
  const url = process.env.SUPABASE_URL;
  const key = process.env.SUPABASE_PUBLISHABLE_KEY;
  if (
    !url ||
    !key ||
    !/^sb_publishable_[\w-]+$/.test(key) ||
    !/^(http:\/\/127\.0\.0\.1:\d+|https:\/\/[a-z\d.-]+)$/.test(url)
  ) {
    throw Error("Run npm run setup or set a Supabase URL and publishable key.");
  }
  return { url, key };
}
