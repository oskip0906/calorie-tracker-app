import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join, resolve } from "node:path";
import { setTimeout as wait } from "node:timers/promises";

// Drive the installed browser through its loopback DevTools endpoint. Never
// attach to a running browser or reuse the user's cookies, extensions or tabs.
export async function chrome(t, issuerKey) {
  const root = resolve(tmpdir());
  const profile = await mkdtemp(join(root, "journal-chrome-"));
  const browser = spawn(
    process.env.CHROME_PATH || "google-chrome",
    [
      "--headless",
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-component-update",
      "--disable-extensions",
      "--disable-sync",
      "--disable-gpu",
      "--remote-debugging-port=0",
      "--user-data-dir=" + profile,
      ...(issuerKey ? ["--ignore-certificate-errors-spki-list=" + issuerKey] : []),
      "about:blank",
    ],
    { windowsHide: true, stdio: "ignore" },
  );
  let socket;
  t.after(async () => {
    socket?.close();
    if (browser.pid && browser.exitCode === null && browser.signalCode === null) {
      const closed = once(browser, "close");
      browser.kill();
      await closed;
    }
    if (dirname(profile) === root && basename(profile).startsWith("journal-chrome-")) {
      await rm(profile, { recursive: true, force: true, maxRetries: 8, retryDelay: 150 });
    }
  });
  await once(browser, "spawn");
  const file = join(profile, "DevToolsActivePort");
  let port;
  for (let i = 0; i < 100 && !port; i++) {
    await wait(100);
    port = Number((await readFile(file, "utf8").catch(() => "")).split("\n")[0]);
  }
  if (!port) throw Error("Chrome did not start. Check CHROME_PATH.");
  const tabs = await (await fetch("http://127.0.0.1:" + port + "/json/list")).json();
  socket = new WebSocket(tabs.find((tab) => tab.type === "page").webSocketDebuggerUrl);
  await once(socket, "open");
  let id = 0;
  const pending = new Map();
  socket.onclose = () => {
    for (const reply of pending.values()) reply({ error: { message: "Chrome disconnected" } });
    pending.clear();
  };
  socket.onmessage = ({ data }) => {
    const message = JSON.parse(data);
    pending.get(message.id)?.(message);
    pending.delete(message.id);
  };
  function send(method, params = {}) {
    return new Promise((ok, fail) => {
      pending.set(++id, ({ error, result }) => (error ? fail(Error(error.message)) : ok(result)));
      socket.send(JSON.stringify({ id, method, params }));
    });
  }
  async function run(expression) {
    const { result, exceptionDetails } = await send("Runtime.evaluate", {
      expression,
      awaitPromise: true,
      returnByValue: true,
    });
    if (exceptionDetails) throw Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
    return result.value;
  }
  async function until(expression) {
    for (let i = 0; i < 150; i++) {
      if (await run("!!(" + expression + ")")) return;
      await wait(30);
    }
    throw Error("Did not reach " + expression);
  }
  async function click({ x, y }, count = 1) {
    for (const type of ["mousePressed", "mouseReleased"]) {
      await send("Input.dispatchMouseEvent", { type, x, y, button: "left", clickCount: count });
    }
  }
  async function tap({ x, y }) {
    await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x, y }] });
    await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  }
  async function key(key, windowsVirtualKeyCode, autoRepeat = false) {
    for (const type of ["keyDown", "keyUp"]) {
      const text = type === "keyUp" ? "" : key === "Enter" ? "\r" : key === " " ? " " : "";
      await send("Input.dispatchKeyEvent", {
        type,
        key,
        windowsVirtualKeyCode,
        autoRepeat: type === "keyDown" && autoRepeat,
        text,
      });
    }
  }
  async function size(width, height) {
    const mobile = width < 600;
    await send("Emulation.setDeviceMetricsOverride", { width, height, mobile, deviceScaleFactor: 1 });
    await send("Emulation.setTouchEmulationEnabled", { enabled: mobile });
  }
  return { send, run, until, click, tap, key, size };
}
