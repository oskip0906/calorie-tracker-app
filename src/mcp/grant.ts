import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, isAbsolute, join } from "node:path";

const file = process.env.CALORIE_TRACKER_AGENT_FILE || join(homedir(), ".calorie-tracker", "agent.json");
export async function readToken(url: string): Promise<string | undefined> {
  try {
    const grant = JSON.parse(await readFile(file, "utf8"));
    if (grant.url === url && typeof grant.token === "string" && /^[a-f0-9]{64}$/.test(grant.token))
      return grant.token;
  } catch {
    /* A missing or invalid file needs a new connection. */
  }
}
export async function storeToken(url: string, token: string) {
  await mkdir(dirname(file), { recursive: true, mode: 0o700 });
  const temp = file + "." + randomUUID();
  await writeFile(temp, "", { flag: "wx", mode: 0o600 });
  try {
    if (process.platform === "win32") {
      const root = process.env.SystemRoot;
      if (!root || !isAbsolute(root)) throw Error("Cannot locate Windows system directory");
      const system = join(root, "System32");
      const options = { windowsHide: true, encoding: "utf8", stdio: "pipe" } as const;
      const user = execFileSync(join(system, "whoami.exe"), ["/user", "/fo", "csv", "/nh"], options);
      const sid = user.match(/S-1-[0-9-]+/)?.[0];
      if (!sid) throw Error("Cannot restrict agent file");
      execFileSync(join(system, "icacls.exe"), [temp, "/inheritance:r", "/grant:r", "*" + sid + ":F"], options);
    }
    await writeFile(temp, JSON.stringify({ url, token }));
    await rename(temp, file);
  } finally {
    await rm(temp, { force: true });
  }
}
