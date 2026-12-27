import assert from "node:assert/strict";
import { beginRemote, remote } from "../remote.mjs";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fixture } from "../helpers.mjs";
import { createGateway } from "../../scripts/gateway.mjs";
import { chrome } from "./chrome.mjs";

const item = { food: "Soup", portion: "1 bowl", kcal: 120 };
const singleMeal = { label: "Soup", occurred_at: new Date().toISOString(), notes: "", items: [item] };
const groupedMeal = {
  label: "Lunch",
  occurred_at: new Date().toISOString(),
  notes: "",
  items: [item, item, item],
};
const action = "document.querySelector('.teddy-dialog-footer button:last-child')";
const inlineAction = "document.querySelector('.food-form .form-actions button:last-child')";
const title = "document.querySelector('.teddy-dialog .teddy-title')?.textContent";

async function visit(t, width, origin, db) {
  const page = await chrome(t);
  const { send, size } = page;
  await size(width, width < 600 ? 800 : 900);
  for (const pair of db.headers.Cookie.split("; ")) {
    const [name, value] = pair.split("=");
    await send("Network.setCookie", { url: origin, name, value, httpOnly: true });
  }
  await send("Page.navigate", { url: origin });
  return page;
}

function actionPoint(run, until, selector = action) {
  return async (label) => {
    await until(`${selector}?.textContent.trim() === "${label}" && !${selector}.disabled`);
    return run(`(() => {
      ${selector}.scrollIntoView({ block: "nearest" });
      const {x,y,width,height} = ${selector}.getBoundingClientRect();
      return {x: x+width/2, y: y+height/2};
    })()`);
  };
}

async function journal(t, width, seed = false, options) {
  const { origin, signIn } = await fixture(t, options);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const seedMeal = seed === "grouped" ? groupedMeal : singleMeal;
  const entry = seed && (await db("meal_create", { meal: seedMeal }));
  const page = await visit(t, width, origin, db);
  const { send, run, until } = page;
  await until("document.querySelector('#add:enabled')");
  async function fill(id, text) {
    await run(`document.getElementById('${id}').select()`);
    await send("Input.insertText", { text });
  }
  async function pickZone(zone) {
    await run("document.getElementById('zone').focus()");
    await fill("zone", zone);
    await until(`document.querySelector('[role=option][data-highlighted]')?.textContent === "${zone}"`);
    await page.key("Enter", 13);
    await until("!document.querySelector('[role=option]')");
  }
  const point = actionPoint(run, until);
  const inlinePoint = actionPoint(run, until, inlineAction);
  async function open(mode) {
    await until("document.querySelector('.entry-menu:enabled')");
    await run("document.querySelector('.entry-menu').click()");
    await until(`document.querySelector('[role=menuitem][aria-label^="${mode} "]')`);
    await run(`document.querySelector('[role=menuitem][aria-label^="${mode} "]').click()`);
    await until(mode === "Edit" ? "document.querySelector('.food-form')" : action);
  }
  return { ...page, db, entry, origin, fill, pickZone, point, inlinePoint, open };
}

function limitedGateway(limits) {
  const calls = [];
  const blocked = new Set();
  function gateway(config) {
    const app = createGateway({ ...config, limits });
    return (req, res) => {
      const operation = req.url.split("/").at(-1);
      calls.push(operation);
      if (blocked.has(operation)) {
        res.writeHead(429, { "Content-Type": "application/json" });
        return res.end(JSON.stringify({ error: "limited" }));
      }
      app(req, res);
    };
  }
  return { gateway, calls, blocked };
}

async function checkLimit(run, until, outcome) {
  await until("document.querySelector('[role=alert]')");
  const message = await run("document.querySelector('[role=alert]').textContent");
  assert.match(message, outcome);
  assert.match(message, /busy.*limit.*try again later/i);
  assert.doesNotMatch(message, /\d|wait a moment/i);
}

test("full profile setup stops after one attempt and offers sign out", async (t) => {
  const { gateway, calls } = limitedGateway({ accounts: 1 });
  const { origin, signIn } = await fixture(t, { gateway });
  const alice = await signIn();
  await alice("profile_set", { timezone: "UTC" });
  calls.length = 0;
  const bob = await signIn("bob");
  const { run, until } = await visit(t, 390, origin, bob);
  await until("document.querySelector('#zone')");
  // Some browsers expose getReader() without supporting async iteration.
  await run("delete ReadableStream.prototype[Symbol.asyncIterator]");
  assert.equal(await run("typeof ReadableStream.prototype[Symbol.asyncIterator]"), "undefined");
  await run("document.querySelector('.access .teddy-button').click()");
  await until("document.querySelector('h1')?.textContent === 'Calorie Tracker is full'");
  assert.deepEqual(
    await run("[...document.querySelectorAll('.access button')].map(b => b.textContent.trim())"),
    ["Sign out"],
  );
  await run("window.dispatchEvent(new Event('focus'))");
  await run("document.querySelector('.access button:enabled').click()");
  await until("document.querySelector('h1')?.textContent === 'Sign in'");
  assert.deepEqual(calls, ["profile_get", "profile_set"]);
  assert.deepEqual(await bob("profile_get"), { timezone: null });
});

test("a limited inline food create keeps the editable draft", async (t) => {
  const { gateway, calls } = limitedGateway({ storageFull: true });
  const { run, until, fill } = await journal(t, 390, false, { gateway });
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#food0')");
  await fill("food0", item.food);
  await fill("portion0", item.portion);
  await fill("kcal0", String(item.kcal));
  await run("document.querySelector('.food-form button[type=submit]').click()");
  await checkLimit(run, until, /Food not saved.*draft.*storage.*entry limit/);
  assert.deepEqual(
    await run("['food0','portion0','kcal0'].map(id => document.getElementById(id).value)"),
    [item.food, item.portion, String(item.kcal)],
  );
  assert.equal(calls.filter((name) => name === "meal_create").length, 1);
});

test("a limited inline food edit keeps changes available for editing", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  blocked.add("meal_update");
  const { run, until, open, fill } = await journal(t, 390, true, { gateway });
  await open("Edit");
  await fill("food0", "My edit");
  await run("document.querySelector('.food-form button[type=submit]').click()");
  await checkLimit(run, until, /Changes not saved.*draft.*storage.*edit limit/);
  assert.equal(await run("document.querySelector('#food0').value"), "My edit");
  assert.equal(calls.filter((name) => name === "meal_update").length, 1);
});

test("limited setup keeps the time zone form available without retrying", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  blocked.add("profile_set");
  const { origin, signIn } = await fixture(t, { gateway });
  const { run, until } = await visit(t, 390, origin, await signIn());
  await until("document.querySelector('#zone')");
  await run("document.querySelector('.access .teddy-button').click()");
  await checkLimit(run, until, /time zone wasn’t saved/);
  assert.ok(await run("!!document.querySelector('.access .teddy-button:enabled')"));
  assert.deepEqual(calls, ["profile_get", "profile_set"]);
});

test("limited time zone writes are distinct from failed verification", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  const { run, until, pickZone, point, click } = await journal(t, 390, false, { gateway });
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await pickZone("Asia/Tokyo");
  async function change() {
    await run("[...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Change').click()");
    await click(await point("Change time zone"));
  }
  calls.length = 0;
  blocked.add("profile_set");
  await change();
  await checkLimit(run, until, /time zone wasn’t changed/);
  assert.deepEqual(calls, ["profile_set"]);
  blocked.delete("profile_set");
  blocked.add("profile_get");
  await change();
  await until("document.querySelector('[role=alert]')?.textContent.includes('Could not confirm')");
  assert.deepEqual(calls, ["profile_set", "profile_set", "profile_get"]);
});

test("mobile daily goal validates, edits, syncs without meal changes and clears", async (t) => {
  const { db, run, until, fill, point, click } = await journal(t, 390, "grouped");
  const goal = "document.querySelector('.summary-left')";
  const edit = async () => {
    await run("document.querySelector('#daily-goal').click()");
    await until("document.activeElement.id === 'goal-kcal'");
    assert.match(
      await run("document.querySelector('.teddy-dialog').innerText"),
      /Connected agents can read your goal, not change it/,
    );
  };
  await edit();
  for (const value of ["0", "1.5", "-1", "1e3"]) {
    await fill("goal-kcal", value);
    await click(await point("Save goal"));
    await until("document.querySelector('#goal-error')");
  }
  await fill("goal-kcal", "720");
  await click(await point("Save goal"));
  await until(goal + "?.textContent.includes('360 kcal left')");
  assert.match(await run("document.querySelector('[role=meter]').getAttribute('aria-valuetext')"), /, 50%$/);
  await edit();
  await fill("goal-kcal", "300");
  await click(await point("Save goal"));
  await until(goal + "?.textContent.includes('60 kcal over goal')");
  const saved = await db("goal_get");
  assert.equal(saved.kcal, 300);
  await db("goal_set", { ...saved, kcal: 400 });
  await run("window.dispatchEvent(new Event('focus'))");
  await until(goal + "?.textContent.includes('40 kcal left')");
  assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
  await run("document.querySelector('#nav-history').click()");
  await until("document.querySelector('.week-days')");
  assert.equal(await run(goal), null);
  await run("document.querySelector('#nav-journal').click()");
  await until("document.querySelector('#daily-goal:enabled')");
  await edit();
  await run("document.querySelector('.footer-start').click()");
  await click(await point("Clear goal"));
  await until("document.querySelector('#daily-goal')?.textContent === 'Set daily goal' && !document.querySelector('[role=meter]')");
  assert.equal((await db("goal_get")).kcal, null);
  assert.equal(await run("document.querySelectorAll('.entry-menu').length"), 1);
});

test("an open journal rolls over at local midnight, preserving the goal", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "America/Toronto" });
  await db("goal_set", { version: null, kcal: 360 });
  await db("meal_create", { meal: { ...groupedMeal, occurred_at: "2026-03-09T03:00Z" } });
  const { run, until, send } = await visit(t, 1280, origin, db);
  await until("document.querySelector('#daily-goal:enabled')");
  // Advance the journal's wall clock only. Session and grant lifetimes use Date.now().
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: `
    const offset = Date.parse("2026-03-09T03:59:58.500Z") - Date.now();
    window.Date = class extends Date {
      constructor(...args) { super(...(args.length ? args : [Date.now() + offset])); }
    };`,
  });
  await send("Page.reload");
  await until("document.querySelector('.summary-left')?.textContent === '0 kcal left'");
  await until("document.body.innerText.includes('No entries for this day')");
  await until("document.querySelector('[role=meter]')");
  assert.equal(await run("document.querySelector('[role=meter]').ariaValueNow"), "0");
  assert.equal(await run("history.state.day"), "2026-03-09");
});

test("choosing the displayed date reloads newly saved foods", async (t) => {
  const { db, run, until, key } = await journal(t, 1280);
  await db("meal_create", { meal: singleMeal });
  assert.equal(await run("document.querySelectorAll('.entry-menu').length"), 0);
  await run(`document.querySelector('#pick-date').focus()`);
  await key("Enter", 13);
  const selectedDay = "document.querySelector('.teddy-calendar .teddy-selected button')";
  await until(selectedDay);
  assert.equal(await run("document.querySelectorAll('.entry-menu').length"), 0);
  await run(selectedDay + ".click()");
  await until("document.querySelectorAll('.entry-menu').length === 1");
  assert.ok(await run("document.body.innerText.includes('Soup')"));
});

test("inline food entry saves with Enter and optional portion defaults cleanly on desktop and mobile", async (t) => {
  for (const width of [360, 1280]) {
    const { run, until, fill, key } = await journal(t, width);
    await run("document.querySelector('#add').click()");
    await until("document.activeElement.id === 'food0'");
    await fill("food0", "Banana");
    await fill("kcal0", "105");
    await key("Enter", 13);
    await until("document.querySelectorAll('.entry-menu').length === 1");
    assert.ok(await run("document.body.innerText.includes('Banana')"));
    assert.ok(await run("document.body.innerText.includes('1 serving')"));
    assert.ok(await run("document.body.innerText.includes('105')"));
    assert.equal(await run("document.querySelector('.teddy-dialog')"), null);
    assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
  }
});

test("an open inline draft survives silent renewal and disappears on rejected identity", async (t) => {
  let grants = 0;
  const { run, until, fill } = await journal(t, 1280, false, {
    alterClaims: (claims) => ({
      ...claims,
      exp: claims.iat + 3,
      sub: ++grants <= 2 ? claims.sub : "bob",
    }),
  });
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#food0')");
  await fill("food0", "Private draft");
  for (let i = 0; i < 100 && grants < 2; i++) await wait(40);
  assert.equal(grants, 2);
  assert.equal(await run("document.querySelector('#food0')?.value"), "Private draft");
  await until("document.querySelector('h1')?.textContent === 'Session expired'");
  assert.equal(await run("document.querySelector('#nav-journal, #food0') === null"), true);
  assert.equal(grants, 3);
});

test("a delayed renewal in another tab cannot undo sign-out", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { run, until, send, point } = await journal(t, 1280);
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await run(`[...document.querySelectorAll('button')].find(b => b.textContent.trim() === "Sign out").click()`);
  await point("Sign out");
  const request = globalThis.fetch;
  let renewing = false;
  const release = Promise.withResolvers();
  t.mock.method(globalThis, "fetch", async (url, init) => {
    if (String(url).endsWith("/token")) {
      renewing = true;
      await release.promise;
    }
    return request(url, init);
  });
  try {
    t.mock.timers.tick(3600_000);
    await send("Runtime.evaluate", { expression: "window.peer = window.open('/')", userGesture: true });
    for (let i = 0; i < 100 && !renewing; i++) await wait(40);
    assert.ok(renewing);
    await run(`${action}.click()`);
    await wait(100);
    assert.ok(await run("!!document.querySelector('.teddy-dialog')"));
  } finally {
    release.resolve();
  }
  await until("document.body.innerText.includes('Continue with')");
  await until("window.peer.document.body.innerText.includes('Continue with')");
  assert.deepEqual(await run("fetch('/api/session').then(r => r.json())"), { authenticated: false });
});

for (const [mode, width] of [
  ["Edit", 360],
  ["Edit", 1280],
  ["Delete", 360],
]) {
  test(`stale inline ${mode} at ${width}px opens the current revision for a fresh decision`, async (t) => {
    const { db, entry, run, until, open, fill, click, tap, point, inlinePoint } = await journal(t, width, true);
    await open(mode);
    const { id, revision } = entry;
    await db("meal_update", {
      id,
      revision,
      meal: { ...singleMeal, label: "New soup", items: [{ ...item, food: "New soup" }] },
    });
    if (mode === "Edit") {
      await fill("food0", "My edit");
      await run("document.querySelector('.food-form button[type=submit]').click()");
      const loadLatest = await inlinePoint("Load latest");
      await click(loadLatest);
      await until("document.querySelector('#food0')?.value === 'New soup'");
      assert.equal((await db("meal_get", { id })).revision, revision + 1);
      await fill("food0", "Edited current soup");
      await run("document.querySelector('.food-form button[type=submit]').click()");
      await until("document.querySelector('.teddy-toast')");
      assert.equal((await db("meal_get", { id })).items[0].food, "Edited current soup");
    } else {
      await click(await point("Delete"));
      const reviewLatest = await point("Review latest");
      await tap(reviewLatest);
      await until("document.body.innerText.includes('Delete “New soup”?')");
      const confirm = await point("Delete");
      assert.equal((await db("meal_get", { id })).items[0].food, "New soup");
      await wait(550);
      await tap(confirm);
      await until("document.querySelector('.teddy-toast')");
      assert.equal((await db.post("meal_get", { id })).status, 404);
    }
  });
}

test("limited approval leaves no grant and tells the person how to retry", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  const { origin, run, until, send, db } = await journal(t, 390, false, { gateway });
  blocked.add("connection_request");
  const flow = await beginRemote(t, origin);
  await send("Page.navigate", { url: flow.saved.url.href });
  await until(`${action}?.textContent === "Allow until revoked" && !${action}.disabled`);
  await run(`${action}.click()`);
  await checkLimit(run, until, /Access wasn’t granted/);
  assert.ok(await run("!!document.querySelector('main [role=alert]')"));
  assert.equal(await run("sessionStorage.getItem('authorization-ticket')"), null);
  assert.equal(calls.filter((name) => name === "connection_request").length, 1);
  assert.deepEqual((await db("grants_list")).grants, []);
});

test("cancel clears the pending ticket and a failed revocation shows a recovery action in the dialog", async (t) => {
  const { gateway, blocked } = limitedGateway();
  const { run, until, origin, db, send, point, click } = await journal(t, 390, false, { gateway });
  const flow = await beginRemote(t, origin, "none", origin + "/privacy.html");
  await send("Page.navigate", { url: flow.saved.url.href });
  await until("document.querySelector('.teddy-dialog-footer button:enabled')?.textContent === 'Cancel request'");
  await run("document.querySelector('.teddy-dialog-footer button').click()");
  await until("location.pathname === '/privacy.html' && location.search.includes('error=access_denied')");
  assert.equal(await run("sessionStorage.getItem('authorization-ticket')"), null);
  assert.deepEqual((await db("grants_list")).grants, []);
  await remote(t, origin, db);
  await send("Page.navigate", { url: origin + "/#agents" });
  await until("document.querySelector('article button:enabled')");
  blocked.add("revoke_access");
  await run("document.querySelector('article button').click()");
  await click(await point("Revoke access"));
  await until(
    "document.querySelector('main [role=alert]')?.textContent.includes('Revocation unconfirmed')",
  );
  await run("document.querySelector('main [role=alert] button').click()");
  await until("!document.querySelector('.teddy-dialog') && document.querySelector('article button:enabled')");
});

test("revoked connections stay hidden across stale and failed refreshes", async (t) => {
  const { run, until, point, click } = await journal(t, 390);
  await run(`(() => {
    const original = window.fetch;
    const base = { client_name: "Same name", approved_at: "2026-01-01T00:00:00Z", revoked_at: null };
    window.testGrants = [
      { ...base, id: "random-a", connection_id: "a", expires_at: null },
      { ...base, id: "random-b", connection_id: "b", expires_at: "2099-01-01T00:00:00Z" },
      { ...base, id: "random-c", connection_id: "c", expires_at: "2020-01-01T00:00:00Z" },
      { ...base, id: "random-d", connection_id: "d", expires_at: null, revoked_at: "2026-01-02T00:00:00Z" },
    ];
    window.fetch = (url, options) => {
      if (String(url).endsWith('/grants_list')) {
        if (window.failGrants) return Promise.resolve(new Response('{}', { status: 500 }));
        const grants = window.testGrants.map(g => ({ ...g, id: crypto.randomUUID() }));
        return Promise.resolve(Response.json({ grants }));
      }
      if (String(url).endsWith('/revoke_access')) {
        window.failGrants = true;
        return Promise.resolve(Response.json({ ok: true }));
      }
      return original(url, options);
    };
  })()`);
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelectorAll('article.grant').length === 3");
  assert.ok(await run("document.body.innerText.includes('Access lasts until you revoke it.')"));
  assert.ok(await run("document.body.innerText.includes('Expired')"));
  await run("document.querySelector('article.grant button').click()");
  await click(await point("Revoke access"));
  await until("document.body.innerText.includes('Access revoked.')");
  await until("document.body.innerText.includes('Couldn’t refresh agent access')");
  assert.equal(await run("document.querySelectorAll('article.grant button').length"), 1);
  assert.equal(await run("document.querySelectorAll('article.grant').length"), 2);
  await run("window.failGrants = false; document.querySelector('#check-grants').click()");
  await until("document.querySelector('#check-grants:enabled')");
  assert.equal(await run("document.body.innerText.includes('Access lasts until you revoke it.')"), false);
  assert.equal(await run("document.querySelectorAll('article.grant').length"), 2);
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('#check-grants:enabled')");
  assert.equal(await run("document.querySelectorAll('article.grant').length"), 2);
});

test("a confirmed revoke removes the agent and its open dialog in another tab", async (t) => {
  const { origin, db, run, until, send, point, click } = await journal(t, 1280);
  await remote(t, origin, db);
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('article.grant button:enabled')");
  await send("Runtime.evaluate", { expression: "window.peer = window.open('/#agents')", userGesture: true });
  const other = "window.peer.document";
  await until(`${other}.querySelector('article.grant button:enabled')`);
  await run(`${other}.querySelector('article.grant button').click()`);
  await until(`${other}.querySelector('.teddy-dialog')`);
  await run("document.querySelector('article.grant button').click()");
  await click(await point("Revoke access"));
  await until("document.body.innerText.includes('Access revoked.')");
  await until(`${other}.body.innerText.includes('No agents connected') && !${other}.querySelector('.teddy-dialog')`);
  assert.equal(await run(`${other}.body.innerText.includes('Test client')`), false);
});

test("History shows totals and opens individual entries only in Journal", async (t) => {
  const { run, until, entry } = await journal(t, 375, "grouped");
  assert.equal(await run("document.title"), "Calorie Tracker");
  await run("document.querySelector('#nav-history').click()");
  await until("document.querySelectorAll('[id^=day-]').length === 7");
  assert.equal(await run("document.title"), "Calorie Tracker");
  assert.equal(await run("document.querySelector('.sum').textContent"), "360");
  assert.equal(await run("document.querySelector('.log, #add, .entry')"), null);
  assert.doesNotMatch(await run("document.body.innerText"), /All meals|Load more|Lunch/);
  await run(`document.getElementById('day-${entry.day}').click()`);
  await until("document.querySelector('#add:enabled')");
  assert.equal(await run("document.querySelector('.entry-name').textContent"), "Lunch");
  for (const view of ["agents", "settings"]) {
    await run(`document.querySelector('#nav-${view}').click()`);
    await until(`document.querySelector('#nav-${view}').ariaCurrent === 'page'`);
    assert.equal(await run("document.title"), "Calorie Tracker");
  }
});

test("copy link offers feedback and a selected fallback on mobile", async (t) => {
  const { run, until, origin } = await journal(t, 320);
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('#copy-link')");
  const status = "document.querySelector('.guide [role=status]').textContent";
  assert.equal(await run(status), "");
  assert.equal(await run("document.querySelector('#mcp-link').value"), origin + "/mcp");
  assert.equal(await run("document.documentElement.scrollWidth <= innerWidth"), true);
  await run(
    "Object.defineProperty(navigator, 'clipboard', {value:{writeText: async text => window.copied = text}})",
  );
  await run("document.querySelector('#copy-link').click()");
  await until(`${status}.includes('Link copied')`);
  assert.equal(await run("window.copied"), origin + "/mcp");
  await run("document.querySelector('.agent-guide button').click()");
  assert.match(await run(status), /Link copied/);
  await run("navigator.clipboard.writeText = async () => { throw Error() }");
  await run("document.querySelector('#copy-link').click()");
  await until(`${status}.includes('Copy the selected link')`);
  assert.ok(
    await run(
      "document.activeElement.id === 'mcp-link' && document.activeElement.selectionStart === 0 && document.activeElement.selectionEnd === document.activeElement.value.length",
    ),
  );
});

test("the mobile agents page leads with connected agents and compact MCP setup", async (t) => {
  const { run, until, size } = await journal(t, 320);
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('#copy-link')");
  const text = await run("document.querySelector('main').innerText");
  assert.match(text, /Connected agents/);
  assert.match(text, /public HTTPS address/);
  await run("document.querySelectorAll('.agent-guide button').forEach(el => el.click())");
  await until("[...document.querySelectorAll('.agent-guide')].every(el => el.innerText.includes('URL'))");
  const guide = await run("document.querySelector('.guide').innerText");
  assert.match(guide, /ChatGPT web.*Plugins.*Add custom MCP server/s);
  assert.match(guide, /Gemini Connected Apps.*Custom apps/s);
  assert.match(guide, /remote MCP with OAuth.*Tools or Connectors.*custom remote MCP server.*paste the URL/s);
  assert.match(guide, /same account.*approve access/s);
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.guide a'), a => [a.href, a.target, a.rel])"), [
    ["https://chatgpt.com/plugins", "_blank", "noopener noreferrer"],
    ["https://gemini.google.com/apps", "_blank", "noopener noreferrer"],
  ]);
  assert.ok(
    await run(
      "document.querySelector('.grants').getBoundingClientRect().top < document.querySelector('.guide').getBoundingClientRect().top",
    ),
  );
  assert.equal(await run("document.querySelector('main textarea, #copy-instructions')"), null);
  for (const width of [320, 768, 1280]) {
    await size(width, 800);
    assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
  }
});

test("authorization survives sign-in and setup, requires a fresh decision and can be revoked by name", async (t) => {
  const { origin } = await fixture(t);
  const flow = await beginRemote(t, origin, "none", origin + "/privacy.html");
  const { run, until, click, send, size } = await chrome(t);
  await size(360, 800);
  await send("Page.navigate", { url: flow.saved.url.href });
  await until("document.querySelector('.access .teddy-button') && !location.hash");
  await run("document.querySelector('.access .teddy-button').click()");
  await until("document.querySelector('button[value=alice]')");
  await run("document.querySelector('button[value=alice]').click()");
  await until("document.querySelector('#zone')");
  await run("document.querySelector('.access .teddy-button').click()");
  await until(`${title} === "Review agent access"`);
  assert.ok(await run("document.querySelector('.teddy-dialog').innerText.includes('Test client')"));
  assert.ok(await run("document.querySelector('.teddy-dialog').innerText.includes('/privacy.html')"));
  const point = actionPoint(run, until);
  assert.equal(await run("document.querySelectorAll('.teddy-dialog-footer button:disabled').length"), 2);
  const allow = await point("Allow until revoked");
  await send("Network.enable");
  const network = { latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
  await send("Network.emulateNetworkConditions", { ...network, offline: true });
  await until("document.querySelectorAll('.teddy-dialog-footer button:disabled').length === 2");
  await send("Network.emulateNetworkConditions", { ...network, offline: false });
  await until("document.querySelectorAll('.teddy-dialog-footer button:enabled').length === 2");
  await click(allow, 2);
  await wait(60);
  assert.equal(await run(title), "Review agent access");
  await click(allow);
  await until("location.pathname === '/privacy.html' && location.search.includes('code=')");
  const callback = new URL(await run("location.href"));
  assert.equal(callback.searchParams.get("state"), flow.state);
  const agent = await flow.finish(callback.searchParams.get("code"));
  assert.equal((await agent("connection_status")).status, "connected");
  assert.equal(await run("sessionStorage.getItem('authorization-ticket')"), null);
  await send("Page.navigate", { url: origin + "/#agents" });
  await until("document.querySelector('article button:enabled')");
  await run("document.querySelector('article button').click()");
  assert.equal(await run(`${action}.disabled`), true);
  await click(await point("Revoke access"));
  await until("document.body.innerText.includes('Access revoked.')");
  await until("document.body.innerText.includes('No agents connected')");
  assert.equal(await run("document.body.innerText.includes('Test client')"), false);
  await assert.rejects(agent("connection_status"), { code: 401 });
});

test("an external save updates the journal automatically and leaves the open inline draft intact", async (t) => {
  const { origin, db, run, until, fill } = await journal(t, 1024);
  const agent = await remote(t, origin, db);
  const save = async (label) => {
    const { draft_id } = await agent("preview_meal", { ...groupedMeal, label });
    await agent("save_meal", { draft_id, confirmed: true });
  };
  await save("Agent lunch");
  await run("window.dispatchEvent(new Event('focus'))");
  await until("document.body.innerText.includes('Agent lunch')");
  // Exercise the timer too, without changing the browser's focus.
  await save("Agent snack");
  await wait(15000);
  await until("document.body.innerText.includes('Agent snack')");
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#food0')");
  await fill("food0", "My unsaved snack");
  await save("Agent dinner");
  await run("window.dispatchEvent(new Event('focus'))");
  await wait(250);
  assert.equal(await run("document.querySelector('#food0').value"), "My unsaved snack");
});

test("discard, time zone and sign-out keep a safe first action", async (t) => {
  const { run, until, fill, pickZone, point, click, db } = await journal(t, 360);
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#food0')");
  await fill("food0", "Unsaved food");
  await run("document.querySelector('#cancel-entry').click()");
  await until("document.body.innerText.includes('Discard changes?')");
  await until("document.activeElement.textContent.trim() === 'Keep editing'");
  assert.equal(await run(`${action}.disabled`), true);
  await click(await point("Discard"));
  await until("!document.querySelector('.food-form') && document.querySelector('#add:enabled')");
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await pickZone("Asia/Tokyo");
  for (const [open, confirm] of [
    ["Change", "Change time zone"],
    ["Sign out", "Sign out"],
  ]) {
    await run(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim() === "${open}").click()`);
    await until("document.activeElement.textContent.trim() === 'Cancel'");
    assert.equal(await run(`${action}.disabled`), true);
    const next = await point(confirm);
    assert.equal((await db("profile_get")).timezone, "UTC");
    if (open === "Sign out") await click(next);
    else await run("document.activeElement.click()");
    await until("!document.querySelector('.teddy-dialog')");
  }
  await until("document.body.innerText.includes('Continue with')");
});

test("the saved and system palettes apply before the app bundle loads", async (t) => {
  const { run, send, until, origin } = await journal(t, 1280);
  await send("Network.enable");
  await send("Network.setBlockedURLs", { urls: ["*/assets/*.js"] });
  for (const [system, preference, expected] of [
    ["dark", null, "dark"],
    ["light", "dark", "dark"],
    ["dark", "light", "light"],
  ]) {
    await send("Emulation.setEmulatedMedia", { features: [{ name: "prefers-color-scheme", value: system }] });
    if (preference) await run(`localStorage.setItem('calorie-theme','${preference}')`);
    await send("Page.navigate", { url: origin + "?system=" + system + "&theme=" + preference });
    await until(`location.search.endsWith("theme=${preference}") && document.readyState === 'complete'`);
    assert.equal(await run("document.getElementById('root').childElementCount"), 0);
    assert.equal(
      await run("getComputedStyle(document.body).backgroundColor"),
      expected === "dark" ? "rgb(40, 40, 40)" : "rgb(246, 241, 228)",
    );
  }
});
