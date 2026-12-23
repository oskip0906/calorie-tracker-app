import assert from "node:assert/strict";
import test from "node:test";
import { createGateway } from "../../scripts/gateway.mjs";
import { fixture } from "../helpers.mjs";
import { chrome } from "./chrome.mjs";

async function openJournal(t, source = "", prepare) {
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
  await prepare?.(page, db);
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

const holdGoal = `
  const original = window.fetch;
  window.fetch = async (...args) => {
    const response = await original(...args);
    if (args[0].endsWith("/goal_get")) await new Promise(resolve => window.release = resolve);
    return response;
  };
`;

for (const [state, kcal, expected] of [
  ["set", 2200, "2,100 kcal left"],
  ["unset", null, "Set a goal to see"],
  ["warning", 200, "50% of daily goal reached"],
]) {
  test(`mobile meal controls stay usable and stationary while the goal loads (${state})`, async (t) => {
    const { run, until } = await openJournal(t, holdGoal, async (page, db) => {
      await page.size(375, 812);
      if (kcal) await db("goal_set", { kcal, version: null });
      await db("meal_create", {
        meal: {
          label: "Lunch",
          occurred_at: new Date().toISOString(),
          notes: "",
          items: [{ food: "Soup", portion: "bowl", kcal: 100 }],
        },
      });
    });
    const positions = () =>
      run(`["#add:enabled", ".meal summary", ".meal footer button:enabled"]
        .map(selector => document.querySelector(selector).getBoundingClientRect().top)`);
    await until("window.release && document.querySelector('#add:enabled')");
    assert.equal(await run("document.body.innerText.includes('Daily goal unavailable')"), false);
    const before = await positions();
    assert.ok(before[0] > 0 && before[0] < 812);
    await run("window.release()");
    await until(ready);
    assert.ok(await run(`document.querySelector('.goal').innerText.includes('${expected}')`));
    assert.deepEqual(await positions(), before);
    assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
  });
}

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
