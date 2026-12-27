import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "../helpers.mjs";
import { chrome } from "./chrome.mjs";

const name = "Slow-roasted heirloom tomato and burrata sourdough sandwich with basil pesto";
const unbroken = "Pneumonoultramicroscopicsilicovolcanoconiosis".repeat(3);
const noon = new Date().toISOString().slice(0, 10) + "T12:00:00Z";
const meal = (label, items, notes = "", occurred_at = noon) => ({
  label,
  notes,
  occurred_at,
  items: items.map(([food, portion, kcal]) => ({ food, portion, kcal })),
});
const group = meal(name, [
  ["Tomatoes", "2 generously heaped ladles", 100000],
  ["Burrata", "1", 330],
  ["Sourdough", "2 slices", 260],
], "A long note. ".repeat(20));

async function open(t, width, meals = []) {
  const { origin, signIn } = await fixture(t);
  const db = await signIn();
  await db("profile_set", { timezone: "UTC" });
  await db("goal_set", { kcal: 2100, version: null });
  for (const value of meals) await db("meal_create", { meal: value });
  const page = await chrome(t);
  await page.size(width, width < 600 ? 800 : 900);
  for (const pair of db.headers.Cookie.split("; ")) {
    const [name, value] = pair.split("=");
    await page.send("Network.setCookie", { url: origin, name, value, httpOnly: true });
  }
  await page.send("Page.navigate", { url: origin });
  await page.until("document.querySelector('#daily-goal:enabled')");
  const press = (selector) => page.run(`document.querySelector('${selector}').click()`);
  async function fill(id, text) {
    await page.run(`document.getElementById('${id}').focus()`);
    await page.run(`document.getElementById('${id}').select()`);
    await page.send("Input.insertText", { text });
  }
  return { ...page, db, press, fill };
}

test("long names, notes and amounts fit from 320px to 1440px without moving the calorie column", async (t) => {
  const single = meal(unbroken, [[unbroken, "1 extraordinarily large serving", 12345]], "Note ".repeat(60));
  const { run, until, size, press } = await open(t, 1440, [group, single, meal("Water", [["Water", "1 glass", 0]])]);
  const fits = () => run("document.documentElement.scrollWidth <= innerWidth");
  await press(".entry-toggle");
  for (const width of [1440, 1024, 768, 390, 320]) {
    await size(width, 800);
    assert.ok(await fits(), "journal at " + width);
    const edges = await run(
      "[...document.querySelectorAll('.entry-kcal, .ingredients li > :last-child')].map(e => Math.round(e.getBoundingClientRect().right))",
    );
    assert.equal(edges.length, 6);
    assert.equal(new Set(edges).size, 1, "amounts at " + width + ": " + edges);
    // The total stays on one line and clear of the goal.
    assert.ok(
      await run(`(() => {
        const [sum, left, bar] = ['.sum', '.summary-left', '.summary-bar'].map(s => document.querySelector(s).getBoundingClientRect());
        return sum.height < 48 && sum.right <= left.left && sum.bottom <= bar.top + 1 && left.bottom <= bar.top + 1;
      })()`),
      "summary at " + width,
    );
    await press(".entry-menu");
    await until("document.querySelector('[role=menu]')");
    assert.ok(
      await run("(r => r.left >= 0 && r.right <= innerWidth)(document.querySelector('[role=menu]').getBoundingClientRect())"),
    );
    await press("[role=menuitem]");
    await until("document.querySelector('.food-form')");
    assert.ok(await fits(), "editor at " + width);
    await press("#cancel-entry");
    await until("!document.querySelector('.food-form')");
    if (width < 600) {
      await run("scrollTo(0, document.body.scrollHeight)");
      assert.ok(
        await run(
          "document.querySelector('.log').getBoundingClientRect().bottom <= document.querySelector('nav').getBoundingClientRect().top",
        ),
      );
      const small = await run(`[...document.querySelectorAll('nav a, .date-nav button, .page-actions button, .entry-menu')]
        .map(e => e.getBoundingClientRect()).filter(r => r.width && (r.width < 44 || r.height < 42)).length`);
      assert.equal(small, 0, "touch targets at " + width);
      await run("scrollTo(0, 0)");
    }
  }
  for (const view of ["history", "agents", "settings"]) {
    await press("#nav-" + view);
    await until(`document.querySelector('#nav-${view}').ariaCurrent === 'page'`);
    for (const width of [1440, 1024, 768, 390, 320]) {
      await size(width, 800);
      assert.ok(await fits(), view + " at " + width);
    }
  }
});

test("every Add food action opens the same form and returns focus on cancel", async (t) => {
  for (const width of [390, 1280]) {
    const { run, until, press, key } = await open(t, width);
    for (const id of ["add", "add-first"]) {
      await press("#" + id);
      await until("document.activeElement.id === 'food0'");
      assert.equal(await run("document.querySelectorAll('.food-form').length"), 1);
      assert.ok(
        await run(
          "document.querySelector('.form-actions').getBoundingClientRect().bottom <= (innerWidth < 720 ? document.querySelector('nav').getBoundingClientRect().top : innerHeight)",
        ),
      );
      if (id === "add") await press("#cancel-entry");
      else await key("Escape", 27);
      await until(`document.activeElement.id === '${id}'`);
    }
  }
});

test("leaving with an unsaved draft asks first, including the browser's Back button", async (t) => {
  const { run, until, press, fill } = await open(t, 390);
  await press('[aria-label="Previous day"]');
  await until("document.querySelector('#add:enabled')");
  const day = await run("history.state.day");
  await press("#add");
  await until("document.querySelector('#food0')");
  await fill("food0", "Half-typed");
  const asked = "document.activeElement.textContent === 'Keep editing'";
  for (const leave of ["document.querySelector('#nav-history').click()", "history.back()"]) {
    await run(leave);
    await until(asked);
    assert.equal(await run("history.state.day"), day);
    assert.equal(await run("location.hash"), "#journal");
    await run("document.activeElement.click()");
    await until("!document.querySelector('.teddy-dialog') && document.querySelector('#food0')?.value === 'Half-typed'");
  }
  await run("history.back()");
  await until(asked);
  await until("document.querySelector('.teddy-dialog-footer [data-variant=destructive]:enabled')");
  await press(".teddy-dialog-footer [data-variant=destructive]");
  await until(`history.state?.day !== '${day}' && document.querySelector('#add:enabled')`);
  assert.equal(await run("document.querySelector('h1').innerText.includes('Today')"), true);
  await press("#nav-history");
  await until("document.querySelector('.week-days')");
});

test("a grouped entry can add and remove items with a live total, and rejects bad values in place", async (t) => {
  const { db, run, until, press, fill } = await open(t, 1280, [group]);
  await press(".entry-toggle");
  await until("document.querySelectorAll('.ingredients li').length === 3");
  assert.equal(await run("document.querySelector('.entry-toggle').ariaExpanded"), "true");
  await press(".entry-toggle");
  await until("!document.querySelector('.ingredients')");
  await press(".entry-menu");
  await until("document.activeElement.role === 'menuitem'");
  await press("[role=menuitem]");
  await until("document.activeElement.id === 'label'");
  const total = "document.querySelector('.form-total').innerText";
  const save = "document.querySelector('.food-form [type=submit]')";
  await until(total + " === 'Total: 100,590 kcal'");
  await press('[aria-label="Remove food 1"]');
  await until(total + " === 'Total: 590 kcal'");
  await press("#add-item");
  await until("document.activeElement.id === 'food2'");
  await fill("food2", "Basil");
  assert.ok(await run(save + ".disabled && document.querySelector('#entry-hint').innerText === 'Enter calories.'"));
  await fill("kcal2", "-5");
  await until("document.querySelector('#kcal2-error')?.innerText.includes('negative')");
  assert.equal(await run("document.querySelector('#kcal2').getAttribute('aria-describedby')"), "kcal2-error");
  await fill("kcal2", "5.5");
  await until(total + " === 'Total: 596 kcal'");
  await fill("time", "0705");
  await press(".food-form [type=submit]");
  await until("document.querySelector('.teddy-toast')");
  const day = noon.slice(0, 10);
  const { meals } = await db("history", { ending: day, week: false, cursor_id: null, cursor_time: null });
  assert.deepEqual(meals[0].items.map((i) => i.food), ["Burrata", "Sourdough", "Basil"]);
  assert.equal(meals[0].total_kcal, 595.5);
  assert.equal(Date.parse(meals[0].occurred_at), Date.parse(day + "T07:05:00Z"));
});

test("the entry menu works from the keyboard and Escape returns to its button", async (t) => {
  const { run, until, key, press, click } = await open(t, 1280, [meal("Tea", [["Tea", "1 cup", 2]])]);
  await run("document.querySelector('.entry-menu').focus()");
  await key("Enter", 13);
  await until("document.activeElement.innerText === 'Edit'");
  await key("ArrowDown", 40);
  assert.equal(await run("document.activeElement.innerText"), "Log again");
  await key("ArrowDown", 40);
  assert.equal(await run("document.activeElement.innerText"), "Delete");
  await key("Escape", 27);
  await until("!document.querySelector('[role=menu]')");
  assert.ok(await run("document.activeElement.matches('.entry-menu')"));
  await press(".entry-menu");
  await until("document.querySelector('[role=menu]')");
  await click({ x: 5, y: 500 });
  await until("!document.querySelector('[role=menu]')");
  await press(".entry-menu");
  await until("document.querySelector('[role=menuitem][data-variant=destructive]')");
  await press("[role=menuitem][data-variant=destructive]");
  await until("document.querySelector('[role=alertdialog]')?.innerText.includes('Delete “Tea”?')");
  await until("document.activeElement.textContent === 'Cancel'");
  await run("document.activeElement.click()");
  await until("!document.querySelector('[role=alertdialog]')");
  assert.equal(await run("document.querySelectorAll('.entry-menu').length"), 1);
});

test("dates step, pick and return to today, and the theme button switches palettes", async (t) => {
  const { run, until, press } = await open(t, 1280);
  const heading = "document.querySelector('h1').innerText";
  const today = await run("history.state?.day ?? new Date().toISOString().slice(0, 10)");
  await until(heading + ".endsWith('Today')");
  await press('[aria-label="Next day"]');
  await until("document.querySelector('.page-sub').innerText.includes('Tomorrow')");
  assert.ok(await run("document.activeElement.id !== 'heading'"));
  await press("#today");
  await until(heading + ".endsWith('Today')");
  await press("#pick-date");
  await until("document.querySelector('[role=grid]')");
  const picked = today.endsWith("-15") ? "16" : "15";
  await run(`[...document.querySelectorAll('[role=grid] button')].find(b => b.textContent === '${picked}').click()`);
  await until(`history.state?.day === '${today.slice(0, 8) + picked}' && !document.querySelector('[role=grid]')`);
  await until(heading + `.endsWith(' ${picked}')`);
  const theme = "document.documentElement.classList.contains('dark')";
  const before = await run(theme);
  await press("#theme");
  await until(`${theme} !== ${before}`);
});

test("a long day loads its remaining entries and keeps the full-day summary", async (t) => {
  const meals = Array.from({ length: 22 }, () => meal("Tea", [["Tea", "1 cup", 10]]));
  const { run, until, press } = await open(t, 390, meals);
  const rows = "document.querySelectorAll('.entry-menu').length";
  await until(rows + " === 20");
  assert.ok(await run("document.querySelector('.summary').innerText.includes('22 entries')"));
  assert.equal(await run("document.querySelector('.sum').innerText"), "220");
  await press("#load-more:enabled");
  await until(rows + " === 22 && !document.querySelector('#load-more')");
});

const saved = async (db, day) =>
  (await db("history", { ending: day, week: false, cursor_id: null, cursor_time: null })).meals;

test("earlier foods can be suggested while typing or logged again in one step", async (t) => {
  const yesterday = new Date(Date.now() - 864e5).toISOString().slice(0, 10) + "T12:00:00Z";
  const { db, run, until, press, fill, key } = await open(t, 1440, [
    meal("Porridge", [["Porridge", "1 bowl", 310]], "", yesterday),
  ]);
  await press("#add");
  await until("document.activeElement.id === 'food0'");
  await fill("food0", "porr");
  await until("document.querySelector('[role=option]')?.innerText.includes('Porridge')");
  // Escape closes the suggestions first, and keeps the draft.
  await key("Escape", 27);
  await until("!document.querySelector('[role=option]')");
  assert.equal(await run("document.querySelector('.teddy-dialog')"), null);
  await fill("food0", "porri");
  await until("document.querySelector('[role=option]')");
  await key("ArrowDown", 40);
  await key("Enter", 13);
  await until("document.querySelector('#kcal0').value === '310' && document.activeElement.id === 'kcal0'");
  assert.equal(await run("document.querySelector('#portion0').value"), "1 bowl");
  await key("Enter", 13);
  await until("document.querySelectorAll('.entry').length === 1");
  await press(".recent:enabled");
  await until("document.querySelector('#food0')?.value === 'Porridge'");
  await press(".food-form [type=submit]");
  await until("document.querySelectorAll('.entry').length === 2");
  assert.deepEqual((await saved(db, noon.slice(0, 10))).map((m) => m.total_kcal), [310, 310]);
  // From an earlier day, the menu brings the food to today.
  await press('[aria-label="Previous day"]');
  await until("document.querySelectorAll('.entry').length === 1 && document.querySelector('.entry-menu:enabled')");
  await press(".entry-menu");
  await until("document.querySelector('[role=menuitem][aria-label=\"Log Porridge again\"]')");
  await press('[role=menuitem][aria-label="Log Porridge again"]');
  await until("document.querySelector('#food0')?.value === 'Porridge' && document.querySelector('h1').innerText.endsWith('Today')");
  await until("document.querySelectorAll('.entry').length === 2");
  assert.equal(await run("document.querySelector('#food0').value"), "Porridge");
});

test("shortcuts change the day and open the form, but not while typing", async (t) => {
  const { run, until, key } = await open(t, 1280);
  const day = "history.state?.day";
  const typed = (k) => key(k, k.toUpperCase().charCodeAt(0));
  await typed("[");
  await until(day);
  const before = await run(day);
  await until("document.querySelector('#add:enabled')");
  await typed("]");
  await until(`${day} !== '${before}' && document.querySelector('#add:enabled')`);
  await typed("[");
  await until(`${day} === '${before}' && document.querySelector('#add:enabled')`);
  await typed("t");
  await until(`${day} !== '${before}' && document.querySelector('#add:enabled')`);
  await typed("n");
  await until("document.activeElement.id === 'food0'");
  await typed("[");
  assert.notEqual(await run(day), before);
});

test("the shown week downloads as one CSV file", async (t) => {
  const { run, until, press } = await open(t, 1280, [meal("Tea", [["Tea", "1 cup", 2]])]);
  await run(`(() => {
    const create = URL.createObjectURL;
    URL.createObjectURL = (blob) => { blob.text().then(text => { window.csv = text; }); return create.call(URL, blob); };
    HTMLAnchorElement.prototype.click = function () { window.file = this.download; };
  })()`);
  await run("document.querySelector('#nav-history').dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }))");
  await until("document.querySelector('#export:enabled')");
  await press("#export");
  await until("window.csv");
  assert.match(await run("csv"), /^\uFEFF?Date,Time.*\r\n.*,12:00,UTC,Tea,Tea,1 cup,2,\r\n$/);
  assert.match(await run("file"), new RegExp(`to-${noon.slice(0, 10)}.csv$`));
});

test("no page or popup breaks the content security policy", async (t) => {
  const { send, run, until, press } = await open(t, 1280, [group]);
  await send("Page.enable");
  await send("Page.addScriptToEvaluateOnNewDocument", {
    source: "window.blocked = []; addEventListener('securitypolicyviolation', e => blocked.push(e.violatedDirective + ' ' + e.blockedURI));",
  });
  await send("Page.reload");
  await until("window.blocked && document.querySelector('.entry-menu:enabled')");
  for (const [popup, shown] of [
    ["#pick-date", "[role=grid]"],
    [".entry-menu", "[role=menu]"],
    ["#add", ".food-form"],
  ]) {
    await press(popup);
    await until(`document.querySelector('${shown}')`);
  }
  await press("#cancel-entry");
  for (const view of ["history", "agents", "settings"]) {
    await press("#nav-" + view);
    await until(`document.querySelector('#nav-${view}').ariaCurrent === 'page'`);
  }
  await press("#sign-out");
  await until("document.querySelector('.teddy-dialog')");
  assert.deepEqual(await run("blocked"), []);
});
