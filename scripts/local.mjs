import { spawnSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));
// The CLI prints credentials even on successful startup. Never forward its output.
function run(...args) {
  const result = spawnSync(process.execPath, ["node_modules/supabase/dist/supabase.js", ...args], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    maxBuffer: 16 * 1024 * 1024,
  });
  if (result.status !== 0) {
    console.error(
      `Supabase ${args[0]} failed. Check Docker, available memory, ports 54320–54324 and local migrations.`,
    );
    process.exit(1);
  }
  return result.stdout;
}

if (process.argv[2] === "stop") {
  run("stop");
  console.log("Local services stopped. Data retained.");
} else {
  console.log("Starting local Supabase. The first run may take several minutes.");
  run(
    "start",
    "-x",
    "studio,postgres-meta,storage-api,imgproxy,realtime,edge-runtime,logflare,vector,supavisor",
  );
  run("migration", "up");
  let config;
  try {
    config = JSON.parse(run("status", "-o", "json"));
  } catch {
    console.error("Could not read local Supabase configuration.");
    process.exit(1);
  }
  const { API_URL, PUBLISHABLE_KEY } = config;
  if (API_URL !== "http://127.0.0.1:54321" || !/^sb_publishable_[\w-]+$/.test(PUBLISHABLE_KEY)) {
    throw new Error("Missing local URL or publishable key.");
  }
  writeFileSync(
    new URL("../.env.local", import.meta.url),
    `SUPABASE_URL=${API_URL}\nSUPABASE_PUBLISHABLE_KEY=${PUBLISHABLE_KEY}\n`,
  );
  console.log("Local configuration ready. Run npm start. Mailbox at http://127.0.0.1:54324");
}
