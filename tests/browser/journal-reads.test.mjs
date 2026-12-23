import assert from "node:assert/strict";
import test from "node:test";
import { createGateway } from "../../scripts/gateway.mjs";
import { fixture } from "../helpers.mjs";
import { chrome } from "./chrome.mjs";

async function openJournal(t, source = "") {
  let reads = 0;
  const { origin, signIn } = await fixture(t, {
    gateway(config) {
      const app = createGateway(config);
      return (req, res) => {
        if (req.url.endsWith("/history")) reads++;
        app(req, res);
      };
    },
  });
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const page = await chrome(t);
  for (const pair of db.headers.Cookie.split("; ")) {
    const [name, value] = pair.split("=");
    await page.send("Network.setCookie", { url: origin, name, value, httpOnly: true });
  }
  await page.send("Page.enable");
  await page.send("Page.addScriptToEvaluateOnNewDocument", { source });
  await page.send("Page.navigate", { url: origin });
  return { ...page, db, reads: () => reads };
}

const ready = "document.querySelector('#daily-goal:enabled')";
const table = "document.querySelector('table')";
const go = (run, view) => run(`document.querySelector('#nav-${view}').click()`);

test("revisiting the day and week reuses recent reads and keeps the original poll deadline", async (t) => {
  const { run, until, reads } = await openJournal(
    t,
    `
    window.now = Date.now();
    Date.now = () => now;
    const timeout = window.setTimeout;
    window.setTimeout = (fn, delay, ...args) => {
      if (![10000, 15000].includes(delay)) return timeout(fn, delay, ...args);
      window.poll = fn;
      window.delay = delay;
    };
  `,
  );
  await until(ready);
  assert.equal(reads(), 2);
  for (let i = 0; i < 2; i++) {
    await go(run, "history");
    await until(table);
    if (!i) await run("now += 5000");
    await go(run, "journal");
    await until(ready);
  }
  // Baseline: 3 x (day + goal) and 2 x week = 8 history calls.
  assert.equal(reads(), 3);
  await until("window.delay === 10000");
  const before = reads();
  for (let i = 1; i <= 4; i++) {
    await run("now += delay; poll()");
    await until(`performance.getEntriesByName(location.origin + '/api/browser/history').length === ${2 + i}`);
    await until(
      `performance.getEntriesByName(location.origin + '/api/browser/goal_get').length === ${1 + Math.floor(i / 2)}`,
    );
  }
  // Four 15s ticks used to cost 8 reads. Meals still refresh on every tick.
  assert.equal(reads() - before, 6);
});

test("meal controls are ready while the goal request is outstanding", async (t) => {
  const { run, until } = await openJournal(
    t,
    `
    const original = window.fetch;
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (args[0].endsWith("/goal_get")) await new Promise(resolve => window.release = resolve);
      return response;
    };
  `,
  );
  // Previously this could only render after releasing the slower request.
  await until("window.release && document.querySelector('#add:enabled')");
  assert.equal(await run("document.body.innerText.includes('Daily goal unavailable')"), false);
  await run("window.release()");
  await until(ready);
});

test("manual refresh supersedes a slow foreground check, including on the next visit", async (t) => {
  const { db, run, until } = await openJournal(t);
  await until(ready);
  await run(`(() => {
    const original = window.fetch;
    window.held = [];
    window.fetch = async (...args) => {
      const response = await original(...args);
      if (args[0].endsWith("/history") || args[0].endsWith("/goal_get")) {
        await new Promise(resolve => held.push(resolve));
      }
      return response;
    };
    window.dispatchEvent(new Event("focus"));
    window.resume = () => { window.fetch = original; };
  })()`);
  await until("held.length === 2");
  await run("resume()");
  await db("goal_set", { kcal: 300, version: null });
  await db("meal_create", {
    meal: {
      label: "Late lunch",
      occurred_at: new Date().toISOString(),
      notes: "",
      items: [{ food: "Soup", portion: "bowl", kcal: 100 }],
    },
  });
  const fresh =
    "document.body.innerText.includes('Late lunch') && document.body.innerText.includes('200 kcal left')";
  await run(`document.querySelector('[aria-label="Refresh journal"]').click()`);
  await until(fresh);
  await run("held.forEach(resolve => resolve())");
  await run("new Promise(done => requestAnimationFrame(() => requestAnimationFrame(() => done(true))))");
  assert.ok(await run(fresh));
  await go(run, "history");
  await until(table);
  await go(run, "journal");
  await until(ready);
  assert.ok(await run(fresh));
});
