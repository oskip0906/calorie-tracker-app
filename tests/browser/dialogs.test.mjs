import assert from "node:assert/strict";
import { beginRemote, remote } from "../remote.mjs";
import test from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { fixture } from "../helpers.mjs";
import { createGateway } from "../../scripts/gateway.mjs";
import { chrome } from "./chrome.mjs";

const item = { food: "Soup", portion: "1 bowl", kcal: 120 };
const meal = { label: "Lunch", occurred_at: new Date().toISOString(), notes: "", items: [item, item, item] };
const action = "document.querySelector('dialog .actions button:last-child')";
const title = "document.querySelector('#dialog-title')?.textContent";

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

function actionPoint(run, until) {
  return async (label) => {
    await until(`${action}?.textContent.trim() === "${label}" && !${action}.disabled`);
    return run(`(() => {
      const {x,y,width,height} = ${action}.getBoundingClientRect();
      return {x: x+width/2, y: y+height/2};
    })()`);
  };
}

async function journal(t, width, seed = false, options) {
  const { origin, signIn } = await fixture(t, options);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  const entry = seed && (await db("meal_create", { meal }));
  const page = await visit(t, width, origin, db);
  const { send, run, until } = page;
  await until("document.querySelector('#add:enabled')");
  async function fill(id, text) {
    await run(`document.getElementById('${id}').select()`);
    await send("Input.insertText", { text });
  }
  const point = actionPoint(run, until);
  async function open(edit) {
    await run("document.querySelector('summary').click()");
    await run(`document.querySelector('footer button[aria-label^="${edit} "]').click()`);
    await until("document.querySelector('dialog[open]')");
  }
  return { ...page, db, entry, origin, fill, point, open };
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
  await run("document.querySelector('.access button.primary').click()");
  await until("document.querySelector('h1')?.textContent === 'Calorie Tracker is full'");
  assert.deepEqual(await run("[...document.querySelectorAll('.access button')].map(b => b.textContent)"), [
    "Sign out",
  ]);
  await run("window.dispatchEvent(new Event('focus'))");
  await run("document.querySelector('.access button:enabled').click()");
  await until("document.querySelector('h1')?.textContent === 'Your meal journal'");
  assert.deepEqual(calls, ["profile_get", "profile_set"]);
  assert.deepEqual(await bob("profile_get"), { timezone: null });
});

test("a limited meal create keeps the review and editable draft", async (t) => {
  const { gateway, calls } = limitedGateway({ storageFull: true });
  const { run, until, fill, point, click } = await journal(t, 390, false, { gateway });
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#label')");
  await fill("label", "Lunch");
  await fill("food0", item.food);
  await fill("portion0", item.portion);
  await fill("kcal0", String(item.kcal));
  await click(await point("Review meal"));
  await click(await point("Save meal"));
  await checkLimit(run, until, /Meal not saved.*draft.*storage.*meal limit/);
  assert.equal(await run(title), "Review meal");
  await run("document.querySelector('dialog .actions button').click()");
  await until("document.querySelector('#label')");
  assert.deepEqual(
    await run("['label','food0','portion0','kcal0'].map(id => document.getElementById(id).value)"),
    ["Lunch", item.food, item.portion, String(item.kcal)],
  );
  assert.equal(calls.filter((name) => name === "meal_create").length, 1);
});

test("a limited meal edit keeps changes available for editing", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  blocked.add("meal_update");
  const { run, until, open, fill, click, point } = await journal(t, 390, true, { gateway });
  await open("Edit");
  await fill("label", "My edit");
  await click(await point("Review changes"));
  await click(await point("Save changes"));
  await checkLimit(run, until, /Changes not saved.*draft.*storage.*edit limit/);
  await run("document.querySelector('dialog .actions button').click()");
  await until("document.querySelector('#label')");
  assert.equal(await run("document.querySelector('#label').value"), "My edit");
  assert.equal(calls.filter((name) => name === "meal_update").length, 1);
});

test("limited setup keeps the time zone form available without retrying", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  blocked.add("profile_set");
  const { origin, signIn } = await fixture(t, { gateway });
  const { run, until } = await visit(t, 390, origin, await signIn());
  await until("document.querySelector('#zone')");
  await run("document.querySelector('.access button.primary').click()");
  await checkLimit(run, until, /time zone wasn’t saved/);
  assert.ok(await run("!!document.querySelector('.access button.primary:enabled')"));
  assert.deepEqual(calls, ["profile_get", "profile_set"]);
});

test("limited time zone writes are distinct from failed verification", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  const { run, until, fill, point, click } = await journal(t, 390, false, { gateway });
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await fill("zone", "Asia/Tokyo");
  async function change() {
    await run(
      "[...document.querySelectorAll('button')].find(b => b.textContent === 'Review change').click()",
    );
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
  const { db, run, until, fill, point, click } = await journal(t, 390, true);
  const goal = "document.querySelector('.goal')";
  const edit = async () => {
    await run("document.querySelector('#daily-goal').click()");
    await until("document.activeElement.id === 'goal-kcal'");
    assert.match(
      await run("document.querySelector('#goal-help').innerText"),
      /Connected agents can read your goal and progress but can’t change your goal/,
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
  await until(goal + "?.textContent.includes('50% of daily goal reached')");
  assert.equal(await run("document.querySelector('progress').position"), 0.5);
  assert.ok(await run(goal + ".textContent.includes('360 kcal left')"));
  await edit();
  await fill("goal-kcal", "300");
  await click(await point("Save goal"));
  await until(goal + "?.textContent.includes('60 kcal over')");
  const saved = await db("goal_get");
  assert.equal(saved.kcal, 300);
  await db("goal_set", { ...saved, kcal: 400 });
  await run("window.dispatchEvent(new Event('focus'))");
  await until(goal + "?.textContent.includes('90% of daily goal reached')");
  assert.equal(await run("document.querySelectorAll('.goal-warning').length"), 1);
  assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
  await run("document.querySelector('#nav-history').click()");
  await until("document.querySelector('table')");
  assert.equal(await run(goal), null);
  await run("document.querySelector('#nav-journal').click()");
  await until("document.querySelector('#daily-goal:enabled')");
  await edit();
  await run("document.querySelector('dialog .danger-ink').click()");
  await click(await point("Clear goal"));
  await until("document.querySelector('[aria-label=\"Set daily goal\"]')");
  assert.equal((await db("goal_get")).kcal, null);
  assert.equal(await run("document.querySelectorAll('summary').length"), 1);
});

test("an open journal rolls over at local midnight, preserving the goal", async (t) => {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "America/Toronto" });
  await db("goal_set", { version: null, kcal: 360 });
  await db("meal_create", { meal: { ...meal, occurred_at: "2026-03-09T03:00Z" } });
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
  await until("document.querySelector('.goal-warning')?.textContent === 'Daily goal reached'");
  await until("document.querySelector('.goal')?.textContent.includes('360 kcal left')");
  assert.equal(await run("document.querySelector('.goal-warning')"), null);
  assert.equal(await run("document.querySelector('progress').value"), 0);
  assert.equal(await run("history.state.day"), "2026-03-09");
});

test("choosing the displayed date reloads newly saved meals", async (t) => {
  const { db, run, until } = await journal(t, 1280);
  await db("meal_create", { meal });
  assert.equal(await run("document.querySelectorAll('summary').length"), 0);
  await run(`document.querySelector('[aria-label^="Choose date"]').click()`);
  await until("document.querySelector('#date-picker')");
  await run(`document.querySelector('button[form="date-picker"]').click()`);
  await until("document.querySelectorAll('summary').length === 1");
  assert.ok(await run("document.body.innerText.includes('Lunch')"));
});

test("holding Space activates once and does not carry into the next confirmation", async (t) => {
  const { run, until, fill, point, send } = await journal(t, 1280);
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#label')");
  await fill("label", "Lunch");
  await fill("food0", item.food);
  await fill("portion0", item.portion);
  await fill("kcal0", String(item.kcal));
  async function space(start) {
    await run(`${action}.focus()`);
    const press = { type: "keyDown", key: " ", windowsVirtualKeyCode: 32, text: " " };
    if (start) await send("Input.dispatchKeyEvent", press);
    await send("Input.dispatchKeyEvent", { ...press, autoRepeat: true });
    await send("Input.dispatchKeyEvent", { type: "keyUp", key: " ", windowsVirtualKeyCode: 32 });
  }
  await point("Review meal");
  await space(true);
  await until(`${title} === 'Review meal'`);
  await point("Save meal");
  await space(false);
  assert.equal(await run("document.querySelectorAll('summary').length"), 0);
  assert.equal(await run(title), "Review meal");
  await space(true);
  await until("document.querySelector('.feedback') && document.querySelector('summary')");
  assert.equal(await run("document.querySelectorAll('summary').length"), 1);
});

test("an open draft survives silent renewal and disappears on rejected identity", async (t) => {
  let grants = 0;
  const { run, until, fill } = await journal(t, 1280, false, {
    alterClaims: (claims) => ({
      ...claims,
      exp: claims.iat + 3,
      sub: ++grants <= 2 ? claims.sub : "bob",
    }),
  });
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#label')");
  await fill("label", "Private draft");
  for (let i = 0; i < 100 && grants < 2; i++) await wait(40);
  assert.equal(grants, 2);
  assert.equal(await run("document.querySelector('#label')?.value"), "Private draft");
  await until("document.querySelector('h1')?.textContent === 'Session expired'");
  assert.equal(await run("document.querySelector('dialog, #nav-journal, #label') === null"), true);
  assert.equal(grants, 3);
});

test("a delayed renewal in another tab cannot undo sign-out", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const { run, until, send, point } = await journal(t, 1280);
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await run(`[...document.querySelectorAll('button')].find(b => b.textContent === "Sign out").click()`);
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
    assert.ok(await run("!!document.querySelector('dialog')"));
  } finally {
    release.resolve();
  }
  await until("document.body.innerText.includes('Continue with')");
  await until("window.peer.document.body.innerText.includes('Continue with')");
  assert.deepEqual(await run("fetch('/api/session').then(r => r.json())"), { authenticated: false });
});

for (const [width, count] of [
  [360, 1],
  [1280, 12],
]) {
  test(`Review needs a separate Save at ${width}px with ${count} ${count === 1 ? "food" : "foods"}`, async (t) => {
    const { run, until, fill, point, click, tap, key, send } = await journal(t, width);
    await run("document.querySelector('#add').click()");
    await until("document.querySelector('#label')");
    await fill("label", "Lunch");
    for (let i = 0; i < count; i++) {
      if (i) {
        await run("document.querySelector('#meal-form fieldset .soft').click()");
        await until(`document.activeElement.id === "food${i}"`);
      }
      await fill("food" + i, item.food);
      await fill("portion" + i, item.portion);
      await fill("kcal" + i, String(item.kcal));
    }
    const review = await point("Review meal");
    const press = width === 360 ? tap : click;
    await press(review);
    await until(`${title} === "Review meal"`);
    await press(review, 2);
    assert.equal(await run(`${action}?.disabled`), true);
    if (width === 360) await send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [review] });
    const save = await point("Save meal");
    if (width === 360) {
      await send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
      await wait(80);
      assert.equal(await run(title), "Review meal");
    }
    await run(`${action}.focus()`);
    await key("Enter", 13, true);
    await key(" ", 32, true);
    await click(save, 2);
    assert.equal(await run(`${action}?.textContent`), "Save meal");
    assert.equal(await run(`${action}?.disabled`), false);
    if (width === 360) await key(" ", 32);
    else await click(save);
    await until("document.querySelector('.feedback button') && document.querySelector('summary')");
    assert.equal(await run("document.querySelectorAll('summary').length"), 1);
    await run("document.querySelector('.feedback button').click()");
    await until("document.activeElement.id === 'heading'");
  });
}

for (const [mode, width] of [
  ["Edit", 360],
  ["Edit", 1280],
  ["Delete", 360],
]) {
  test(`stale ${mode} at ${width}px opens the current revision for a fresh decision`, async (t) => {
    const { db, entry, run, until, open, fill, click, tap, key, point } = await journal(t, width, true);
    await open(mode);
    const { id, revision } = entry;
    await db("meal_update", { id, revision, meal: { ...meal, label: "New lunch" } });
    if (mode === "Edit") {
      await fill("label", "My edit");
      const review = await point("Review changes");
      await click(review);
      await click(review, 2);
      await click(await point("Save changes"));
    } else {
      await click(await point("Delete meal"));
    }
    const current = await point("Review current entry");
    if (mode === "Edit") {
      if (width === 360) {
        await run(`${action}.focus()`);
        await key("Enter", 13);
      } else await click(current);
      await until(`${title} === "Edit meal"`);
      if (width === 360) await tap(current);
      assert.equal(await run("document.querySelector('#label').value"), "New lunch");
      assert.equal((await db("meal_get", { id })).revision, revision + 1);
      await fill("label", "Edited current lunch");
      await click(await point("Review changes"));
      await click(await point("Save changes"));
      await until("document.querySelector('.feedback')");
      assert.equal((await db("meal_get", { id })).label, "Edited current lunch");
    } else {
      await tap(current);
      await wait(230);
      await tap(current);
      await until(`${title} === "Delete meal?"`);
      const confirm = await point("Delete meal");
      assert.equal((await db("meal_get", { id })).label, "New lunch");
      // Leave the browser's multi-tap sequence before the intentional tap.
      await wait(550);
      await tap(confirm);
      await until("document.querySelector('.feedback')");
      assert.equal((await db.post("meal_get", { id })).status, 404);
    }
  });
}

test("Tab keeps the focused field visible above the actions through Notes", async (t) => {
  const { open, run, size, key, send } = await journal(t, 360, true);
  await open("Edit");
  for (const [width, height, scale = 100] of [
    [360, 640],
    [360, 740],
    [360, 800],
    [390, 844],
    [412, 915],
    [1280, 900],
    [1280, 720],
    [1280, 900, 200],
    [1280, 720, 200],
  ]) {
    await size(width, height);
    await send("Page.setFontSizes", { fontSizes: { standard: (16 * scale) / 100 } });
    assert.equal(await run("getComputedStyle(document.documentElement).fontSize"), (16 * scale) / 100 + "px");
    await run("document.querySelector('#dialog-title').focus()");
    let field;
    for (let i = 0; i < 36 && field !== "notes"; i++) {
      await key("Tab", 9);
      const state = await run(`(() => {
        const el = document.activeElement;
        const {top, bottom} = el.getBoundingClientRect();
        const dialog = el.closest('dialog');
        return {field: el.id || el.ariaLabel || el.textContent,
          visible: !!dialog && top >= dialog.getBoundingClientRect().top - 1 &&
            bottom <= dialog.querySelector('.dialog-body').getBoundingClientRect().bottom + 1};
      })()`);
      field = state.field;
      assert.ok(state.visible, `${width}×${height} at ${scale}% obscures ${field}`);
    }
    assert.equal(field, "notes");
  }
});

test("limited approval leaves no grant and tells the person how to retry", async (t) => {
  const { gateway, calls, blocked } = limitedGateway();
  const { origin, run, until, send, db } = await journal(t, 390, false, { gateway });
  blocked.add("connection_request");
  const flow = await beginRemote(t, origin);
  await send("Page.navigate", { url: flow.saved.url.href });
  await until(`${action}?.textContent === "Allow until revoked" && !${action}.disabled`);
  await run(`${action}.click()`);
  await checkLimit(run, until, /Access wasn’t granted/);
  assert.ok(await run("!!document.querySelector('dialog[open] [role=alert]')"));
  assert.equal(await run("sessionStorage.getItem('authorization-ticket')"), null);
  assert.equal(calls.filter((name) => name === "connection_request").length, 1);
  assert.deepEqual((await db("grants_list")).grants, []);
});

test("cancel clears the pending ticket and a failed revocation shows a recovery action in the dialog", async (t) => {
  const { gateway, blocked } = limitedGateway();
  const { run, until, origin, db, send, point, click } = await journal(t, 390, false, { gateway });
  const flow = await beginRemote(t, origin, "none", origin + "/privacy.html");
  await send("Page.navigate", { url: flow.saved.url.href });
  await until("document.querySelector('dialog .actions button:enabled')?.textContent === 'Cancel request'");
  await run("document.querySelector('dialog .actions button').click()");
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
    "document.querySelector('dialog[open] [role=alert]')?.textContent.includes('Revocation unconfirmed')",
  );
  await click(await point("Check agent access"));
  await until("!document.querySelector('dialog') && document.querySelector('article button:enabled')");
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
  await until("document.querySelectorAll('article.record').length === 3");
  assert.ok(await run("document.body.innerText.includes('Access lasts until you revoke it.')"));
  assert.ok(await run("document.body.innerText.includes('Expired')"));
  await run("document.querySelector('article.record button').click()");
  await click(await point("Revoke access"));
  await until("document.body.innerText.includes('Access revoked.')");
  await until("document.body.innerText.includes('Agent access may be out of date')");
  assert.equal(await run("document.querySelectorAll('article.record button').length"), 1);
  assert.equal(await run("document.querySelectorAll('article.record').length"), 2);
  await run("window.failGrants = false; document.querySelector('#check-grants').click()");
  await until("document.querySelector('#check-grants:enabled')");
  assert.equal(await run("document.body.innerText.includes('Access lasts until you revoke it.')"), false);
  assert.equal(await run("document.querySelectorAll('article.record').length"), 2);
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('#check-grants:enabled')");
  assert.equal(await run("document.querySelectorAll('article.record').length"), 2);
});

test("a confirmed revoke removes the agent and its open dialog in another tab", async (t) => {
  const { origin, db, run, until, send, point, click } = await journal(t, 1280);
  await remote(t, origin, db);
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('article.record button:enabled')");
  await send("Runtime.evaluate", { expression: "window.peer = window.open('/#agents')", userGesture: true });
  const other = "window.peer.document";
  await until(`${other}.querySelector('article.record button:enabled')`);
  await run(`${other}.querySelector('article.record button').click()`);
  await until(`${other}.querySelector('dialog[open]')`);
  await run("document.querySelector('article.record button').click()");
  await click(await point("Revoke access"));
  await until("document.body.innerText.includes('Access revoked.')");
  await until(`${other}.body.innerText.includes('No agents connected.') && !${other}.querySelector('dialog')`);
  assert.equal(await run(`${other}.body.innerText.includes('Test client')`), false);
});

test("History shows totals and opens individual meals only in Journal", async (t) => {
  const { run, until, entry } = await journal(t, 375, true);
  assert.equal(await run("document.title"), "Calorie Tracker");
  await run("document.querySelector('#nav-history').click()");
  await until("document.querySelectorAll('tbody button').length === 7");
  assert.equal(await run("document.title"), "Calorie Tracker");
  assert.equal(await run("document.querySelector('.summary .sum').textContent"), "360");
  assert.equal(await run("document.querySelector('.meal-list, #add, .meal')"), null);
  assert.doesNotMatch(await run("document.body.innerText"), /All meals|Load more|Lunch/);
  await run(`document.getElementById('day-${entry.day}').click()`);
  await until("document.querySelector('#add:enabled')");
  assert.equal(await run("document.querySelector('.meal-title b').textContent"), "Lunch");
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
  await run("document.querySelector('.guide summary').click()");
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

test("the mobile agent guide offers manual setup, access management and report examples", async (t) => {
  const { run, until, size, key } = await journal(t, 320);
  await run("document.querySelector('#nav-agents').click()");
  await until("document.querySelector('#copy-link')");
  const url = await run("location.href");
  await run("document.querySelector('.manage-access').focus()");
  await key("Enter", 13);
  await until("document.activeElement.id === 'agent-access'");
  assert.equal(await run("location.href"), url);
  await run("document.querySelectorAll('.guide summary').forEach(el => el.click())");
  const guide = await run("document.querySelector('.account').innerText");
  assert.match(guide, /public HTTPS address/);
  assert.match(guide, /ChatGPT web.*Plugins.*Add custom MCP server/s);
  assert.match(guide, /Gemini Connected Apps.*Custom apps/s);
  assert.deepEqual(await run("Array.from(document.querySelectorAll('.guide a'), a => [a.href, a.target, a.rel])"), [
    ["https://chatgpt.com/plugins", "_blank", "noopener noreferrer"],
    ["https://gemini.google.com/apps", "_blank", "noopener noreferrer"],
  ]);
  assert.match(guide, /remote MCP with OAuth/);
  assert.match(guide, /Tools or Connectors.*custom remote MCP server.*paste the URL/);
  assert.match(guide, /same account.*approve access/);
  assert.doesNotMatch(guide, /Enable Calorie Tracker in the chat|Personal agent instructions|Copy instructions/);
  assert.match(guide, /no universal keyword.*Log this meal in Calorie Tracker/);
  assert.match(guide, /Review the estimate.*confirm to save.*Journal/);
  assert.match(guide, /Revoke access.*confirm to disconnect/);
  assert.match(guide, /What did I eat today/);
  assert.match(guide, /Break down my last seven days by meal/);
  assert.equal(await run("document.querySelector('.account textarea, #copy-instructions')"), null);
  for (const width of [320, 768, 1280]) {
    await size(width, 800);
    assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
    assert.equal(await run("document.querySelector('.manage-access').offsetWidth > 0"), width < 900);
  }
});

test("authorization survives sign-in and setup, requires a fresh decision and can be revoked by name", async (t) => {
  const { origin } = await fixture(t);
  const flow = await beginRemote(t, origin, "none", origin + "/privacy.html");
  const { run, until, click, send, size } = await chrome(t);
  await size(360, 800);
  await send("Page.navigate", { url: flow.saved.url.href });
  await until("document.querySelector('.access button.primary') && !location.hash");
  await run("document.querySelector('.access button.primary').click()");
  await until("document.querySelector('button[value=alice]')");
  await run("document.querySelector('button[value=alice]').click()");
  await until("document.querySelector('#zone')");
  await run("document.querySelector('.access button.primary').click()");
  await until(`${title} === "Review agent access"`);
  assert.ok(await run("document.querySelector('dialog').innerText.includes('Test client')"));
  assert.ok(await run("document.querySelector('dialog').innerText.includes('/privacy.html')"));
  const point = actionPoint(run, until);
  assert.equal(await run("document.querySelectorAll('dialog .actions button:disabled').length"), 2);
  const allow = await point("Allow until revoked");
  await send("Network.enable");
  const network = { latency: 0, downloadThroughput: -1, uploadThroughput: -1 };
  await send("Network.emulateNetworkConditions", { ...network, offline: true });
  await until("document.querySelectorAll('dialog .actions button:disabled').length === 2");
  await send("Network.emulateNetworkConditions", { ...network, offline: false });
  await until("document.querySelectorAll('dialog .actions button:enabled').length === 2");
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
  await until("document.body.innerText.includes('No agents connected.')");
  assert.equal(await run("document.body.innerText.includes('Test client')"), false);
  await assert.rejects(agent("connection_status"), { code: 401 });
});

test("an external save updates the journal automatically and leaves the open draft intact", async (t) => {
  const { origin, db, run, until, fill } = await journal(t, 1024);
  const agent = await remote(t, origin, db);
  const save = async (label) => {
    const { draft_id } = await agent("preview_meal", { ...meal, label });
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
  await until("document.querySelector('#label')");
  await fill("label", "My unsaved snack");
  await save("Agent dinner");
  await run("window.dispatchEvent(new Event('focus'))");
  await wait(250);
  assert.equal(await run("document.querySelector('#label').value"), "My unsaved snack");
});

test("discard, time zone and sign-out keep a safe first action", async (t) => {
  const { run, until, fill, point, click, db } = await journal(t, 360);
  await run("document.querySelector('#add').click()");
  await until("document.querySelector('#label')");
  await fill("label", "Unsaved meal");
  await run("document.querySelector('dialog .actions button').click()");
  await until(`${title} === 'Discard changes?'`);
  assert.equal(await run("document.activeElement.textContent"), "Keep editing");
  assert.equal(await run(`${action}.disabled`), true);
  await click(await point("Discard changes"));
  await until("!document.querySelector('dialog') && !history.state?.editing");
  await run("document.querySelector('#nav-settings').click()");
  await until("document.querySelector('#zone')");
  await fill("zone", "Asia/Tokyo");
  for (const [open, confirm] of [
    ["Review change", "Change time zone"],
    ["Sign out", "Sign out"],
  ]) {
    await run(`[...document.querySelectorAll('button')].find(b=>b.textContent.trim() === "${open}").click()`);
    assert.equal(await run("document.activeElement.textContent"), "Cancel");
    assert.equal(await run(`${action}.disabled`), true);
    const next = await point(confirm);
    assert.equal((await db("profile_get")).timezone, "UTC");
    if (open === "Sign out") await click(next);
    else await run("document.activeElement.click()");
    await until("!document.querySelector('dialog')");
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
      expected === "dark" ? "rgb(17, 29, 26)" : "rgb(250, 248, 242)",
    );
  }
});
