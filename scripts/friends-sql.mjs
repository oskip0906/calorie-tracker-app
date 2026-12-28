// Run after building. This is a local manifest for review, with no gateway access.
import { createHash } from "node:crypto";
import { friendSql } from "../dist/server/friendSql.js";

const calls = Object.entries(friendSql).map(([name, { mode, sql }]) => ({
  name,
  mode,
  sql,
  hash: createHash("sha256").update(JSON.stringify([mode, ...sql])).digest("hex"),
}));
console.log(JSON.stringify({ calls, sql_allowlist: calls.map((call) => call.hash) }, null, 2));
