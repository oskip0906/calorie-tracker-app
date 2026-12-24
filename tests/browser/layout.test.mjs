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
  const click = (selector) => page.run(`document.querySelector('${selector}').click()`);
  async function fill(id, text) {
    await page.run(`document.getElementById('${id}').focus()`);
    await page.run(`document.getElementById('${id}').select()`);
    await page.send("Input.insertText", { text });
  }
  return { ...page, db, press: click, fill };
}

test("long names, notes and amounts fit from 320px to 1440px without moving the calorie column", async (t) => {
  const single = meal(unbroken, [[unbroken, "1 extraordinarily large serving", 12345]], "Note ".repeat(60));
  const { run, until, size, press } = await open(t, 1440, [group, single, meal("Water", [["Water", "1 glass", 0]])]);
  const fits = () => run("document.documentElement.scrollWidth <= innerWidth");
  await press(".food-toggle");
  for (const width of [1440, 1024, 768, 390, 320]) {
    await size(width, 800);
    assert.ok(await fits(), "journal at " + width);
    const edges = await run(
      "[...document.querySelectorAll('.food-row:not(.food-head) .food-kcal')].map(e => Math.round(e.getBoundingClientRect().right))",
    );
    assert.equal(edges.length, 6);
    assert.equal(new Set(edges).size, 1, "amounts at " + width + ": " + edges);
    // The total stays on one line and clear of the goal.
    assert.ok(
      await run(`(() => {
        const [sum, goal, date] = ['.sum', '.goal', '.toolbar-sub'].map(s => document.querySelector(s).getBoundingClientRect());
        const [target, left] = ['.goal-target', '.goal .detail'].map(s => document.querySelector(s).getBoundingClientRect());
        const bar = document.querySelector('progress').getBoundingClientRect();
        return sum.height < 48 && sum.top >= date.bottom && sum.right <= goal.left &&
          target.bottom <= left.top && left.bottom <= bar.top && Math.abs(left.right - bar.right) < 1;
      })()`),
      "summary at " + width,
    );
    await press(".menu-trigger");
    await until("document.querySelector('.menu')");
    assert.ok(
      await run("(r => r.left >= 0 && r.right <= innerWidth)(document.querySelector('.menu').getBoundingClientRect())"),
    );
    await press("[role=menuitem]");
    await until("document.querySelector('.food-composer')");
    assert.ok(await fits(), "editor at " + width);
    await press(".composer-actions .quiet");
    await until("!document.querySelector('.food-composer')");
    if (width < 600) {
      await run("scrollTo(0, document.body.scrollHeight)");
      assert.ok(
        await run(
          "document.querySelector('#add').getBoundingClientRect().bottom <= document.querySelector('nav').getBoundingClientRect().top",
        ),
      );
      const small = await run(`[...document.querySelectorAll('nav a, .icon, .primary, #add')]
        .map(e => e.getBoundingClientRect()).filter(r => r.width && (r.width < 44 || r.height < 44)).length`);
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

test("both Add food actions open the same form and return focus on cancel", async (t) => {
  for (const [width, top] of [
    [390, "add-list"],
    [1280, "add-top"],
  ]) {
    const { run, until, press } = await open(t, width, [meal("Tea", [["Tea", "1 cup", 2]])]);
    for (const id of [top, "add"]) {
      assert.ok(await run(`document.getElementById('${id}').offsetParent !== null`));
      await press("#" + id);
      await until("document.activeElement.id === 'food0'");
      assert.equal(await run("document.querySelectorAll('.food-composer').length"), 1);
      assert.ok(
        await run(
          "document.querySelector('.composer-actions').getBoundingClientRect().bottom <= (innerWidth < 760 ? document.querySelector('nav').getBoundingClientRect().top : innerHeight)",
        ),
      );
      await press(".composer-actions .quiet");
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
  const asked = "document.activeElement.id === 'discard'";
  for (const leave of ["document.querySelector('#nav-history').click()", "history.back()"]) {
    await run(leave);
    await until(asked);
    assert.equal(await run("history.state.day"), day);
    assert.equal(await run("location.hash"), "#journal");
    await press("#discard");
    await until("document.querySelector('#food0')?.value === 'Half-typed'");
  }
  await run("history.back()");
  await until(asked);
  await until("document.querySelector('.food-composer .danger:enabled')");
  await press(".food-composer .danger");
  await until(`history.state?.day !== '${day}' && document.querySelector('#add:enabled')`);
  assert.equal(await run("document.querySelector('h1').innerText.includes('Today')"), true);
  await press("#nav-history");
  await until("document.querySelector('table')");
});

test("a grouped entry can add and remove items with a live total, and rejects bad values in place", async (t) => {
  const { db, run, until, press, fill } = await open(t, 1280, [group]);
  await press(".food-toggle");
  await until("document.querySelectorAll('.food-ingredient').length === 4");
  assert.equal(await run("document.querySelector('.food-toggle').ariaExpanded"), "true");
  await press(".food-toggle");
  await until("!document.querySelector('.food-ingredient')");
  await press(".menu-trigger");
  await until("document.activeElement.role === 'menuitem'");
  await press("[role=menuitem]");
  await until("document.activeElement.id === 'label'");
  const total = "document.querySelector('.ingredient-total').innerText";
  const save = "document.querySelector('.food-composer [type=submit]')";
  await until(total + " === 'Total: 100,590 kcal'");
  await press('[aria-label="Remove food 1"]');
  await until(total + " === 'Total: 590 kcal'");
  await press(".ingredient-foot button");
  await until("document.activeElement.id === 'food2'");
  await fill("food2", "Basil");
  assert.ok(await run(save + ".disabled && document.querySelector('#entry-hint').innerText === 'Enter calories.'"));
  await fill("kcal2", "-5");
  await until("document.querySelector('#kcal2-error')?.innerText.includes('negative')");
  assert.equal(await run("document.querySelector('#kcal2').getAttribute('aria-describedby')"), "kcal2-error");
  await fill("kcal2", "5.5");
  await until(total + " === 'Total: 596 kcal'");
  await fill("time", "0705");
  await press(".food-composer [type=submit]");
  await until("document.querySelector('.feedback')");
  const day = noon.slice(0, 10);
  const { meals } = await db("history", { ending: day, week: false, cursor_id: null, cursor_time: null });
  assert.deepEqual(meals[0].items.map((i) => i.food), ["Burrata", "Sourdough", "Basil"]);
  assert.equal(meals[0].total_kcal, 595.5);
  assert.equal(Date.parse(meals[0].occurred_at), Date.parse(day + "T07:05:00Z"));
});

test("the entry menu works from the keyboard and Escape returns to its button", async (t) => {
  const { run, until, key, press } = await open(t, 1280, [meal("Tea", [["Tea", "1 cup", 2]])]);
  await run("document.querySelector('.menu-trigger').focus()");
  await key("Enter", 13);
  await until("document.activeElement.innerText === 'Edit'");
  await key("ArrowDown", 40);
  assert.equal(await run("document.activeElement.innerText"), "Delete");
  await key("ArrowDown", 40);
  assert.equal(await run("document.activeElement.innerText"), "Edit");
  await key("Escape", 27);
  await until("!document.querySelector('.menu')");
  assert.ok(await run("document.activeElement.matches('.menu-trigger')"));
  await press(".menu-trigger");
  await until("document.querySelector('.menu')");
  await run("document.body.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }))");
  await until("!document.querySelector('.menu')");
  await press(".menu-trigger");
  await until("document.querySelector('.menu .danger-ink')");
  await press(".menu .danger-ink");
  await until("document.querySelector('.food-confirm-bar')?.innerText.includes('Delete “Tea”?')");
  await press(".food-confirm-bar .outline");
  await until("!document.querySelector('.food-confirm-bar')");
  assert.equal(await run("document.querySelectorAll('.menu-trigger').length"), 1);
});

test("dates step, pick and return to today, and the theme button switches palettes", async (t) => {
  const { run, until, press } = await open(t, 1280);
  const heading = "document.querySelector('h1').innerText";
  const today = await run("history.state?.day ?? new Date().toISOString().slice(0, 10)");
  await until(heading + ".endsWith('Today')");
  await press('[aria-label="Next day"]');
  await until("document.querySelector('.toolbar-sub').innerText.includes('Tomorrow')");
  assert.ok(await run("document.activeElement.id !== 'heading'"));
  await press(".toolbar-sub button");
  await until(heading + ".endsWith('Today')");
  await run(`(() => {
    const input = document.querySelector('.date-picker input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '2026-01-07');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  })()`);
  await until(heading + ".includes('Wednesday, January 7')");
  assert.notEqual(today, "2026-01-07");
  const theme = "document.documentElement.dataset.theme";
  const before = await run(theme);
  await press(".theme-toggle");
  await until(`${theme} !== '${before}'`);
});

test("a long day loads its remaining entries and keeps the full-day summary", async (t) => {
  const meals = Array.from({ length: 22 }, () => meal("Tea", [["Tea", "1 cup", 10]]));
  const { run, until, press } = await open(t, 390, meals);
  const rows = "document.querySelectorAll('.menu-trigger').length";
  await until(rows + " === 20");
  assert.ok(await run("document.querySelector('.summary').innerText.includes('22 entries')"));
  assert.equal(await run("document.querySelector('.sum').innerText"), "220");
  await press(".load-more:enabled");
  await until(rows + " === 22 && !document.querySelector('.load-more')");
});
