import { createClient } from "@supabase/supabase-js";
import { randomBytes } from "node:crypto";
import { strict as assert } from "node:assert";
import { execFileSync } from "node:child_process";
import { loadEnvFile } from "node:process";

loadEnvFile(".env.local");
const url = process.env.SUPABASE_URL;
if (url !== "http://127.0.0.1:54321" || !process.env.SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_"))
  throw Error("Database tests require the local stack.");
export function client() {
  return createClient(url, process.env.SUPABASE_PUBLISHABLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}
export async function ok(call) {
  const { data, error } = await call;
  if (error) throw Error("Unexpected failure: " + error.code);
  return data;
}
export async function denied(call) {
  const { error } = await call;
  assert.ok(error, "Expected access or validation failure");
}
export function sql(query) {
  return execFileSync(
    "docker",
    ["exec", "-i", "supabase_db_calorie-tracker", "psql", "-U", "postgres", "-At", "-v", "ON_ERROR_STOP=1"],
    { input: query, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"] },
  ).trim();
}
export async function account() {
  const db = client();
  await ok(db.auth.signInAnonymously());
  await ok(db.from("profiles").insert({ timezone: "America/Toronto" }));
  return db;
}
export const meal = {
  label: "Lunch",
  occurred_at: "2026-03-08T12:30:00-04:00",
  notes: "Synthetic",
  items: [
    { food: "Soup", portion: "1 bowl", kcal: 90.125 },
    { food: "Bread", portion: "1 slice", kcal: 30.375 },
  ],
};
export const agent = client();
export async function request() {
  const token = randomBytes(32).toString("hex");
  const { request_code: code } = await ok(agent.rpc("agent_request_access", { client_name: "Test", token }));
  assert.match(code, /^[A-F0-9]{12}$/);
  return { token, code };
}
export async function pair(db) {
  const grant = await request();
  await ok(db.rpc("connection_request", { code: grant.code, decision: "approve" }));
  return grant;
}
