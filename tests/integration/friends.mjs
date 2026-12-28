// Called by the disposable Hub harness with synthetic browser sessions only.
// The page uses the same browser API as a normal session. No response stubs.
import assert from "node:assert/strict";
import { chrome } from "../browser/chrome.mjs";

export async function checkFriendScreen(origin, viewer, options = {}) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const cleanup = [];
  try {
    const { send, run, until, size } = await chrome({ after: (fn) => cleanup.push(fn) });
    for (const pair of viewer.headers.Cookie.split("; ")) {
      const [name, value] = pair.split("=");
      await send("Network.setCookie", { url: origin, name, value, httpOnly: true });
    }
    await send("Page.enable");
    await send("Page.addScriptToEvaluateOnNewDocument", {
      source: `const request = window.fetch;
        window.personalReads = 0;
        window.fetch = (url, ...rest) => {
          if (String(url).endsWith('/browser/history')) window.personalReads++;
          return request(url, ...rest);
        };`,
    });
    await size(320, 740);
    await send("Page.navigate", { url: origin + "/#friends" });
    const button = (text) =>
      `Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && !b.disabled)`;
    const press = async (text) => {
      await until(button(text));
      await run(button(text) + ".click()");
    };
    const screen = async (name) => {
      assert.equal(await run("document.documentElement.scrollWidth<=innerWidth"), true, name);
      if (options.capture) await options.capture(name, (await send("Page.captureScreenshot")).data);
    };
    await until("document.querySelector('button.friend-row')");
    assert.deepEqual(await run("[...document.querySelectorAll('nav a')].map(a=>a.textContent)"), [
      "Journal",
      "History",
      "Friends",
      "Agents",
      "Settings",
    ]);
    for (const theme of ["light", "dark"]) {
      if ((await run("document.documentElement.classList.contains('dark')")) !== (theme === "dark"))
        await run("document.querySelector('#theme').click()");
      await until("document.documentElement.classList.contains('dark')===" + (theme === "dark"));
      for (const width of [320, 390, 720, 768, 1280]) {
        const label = width + "-" + theme;
        await size(width, 800);
        await until("document.querySelector('.teddy-" + (width < 720 ? "tab-bar" : "top-bar-nav") + "')");
        await run("document.querySelector('#nav-settings').click()");
        await until("document.querySelector('#nav-settings[aria-current]')");
        await run("document.querySelector('#nav-friends').click()");
        await until(
          "document.querySelector('#nav-friends[aria-current]') && document.querySelector('button.friend-row')",
        );
        await run("document.fonts.ready.then(() => true)");
        assert.equal(
          await run("document.querySelector('nav').scrollWidth <= document.querySelector('nav').clientWidth"),
          true,
          label + " navigation",
        );
        await screen("friends-list-" + label);
        await run("document.querySelector('button.friend-row').click()");

        await until("document.querySelectorAll('.shared-week tbody tr').length===7");
        assert.equal(await run("location.hash"), "#friends");
        assert.equal(await run("document.querySelectorAll('table button, table a').length"), 0);
        assert.match(await run("document.querySelector('table').innerText"), /Today/);
        assert.match(await run("document.querySelector('.friend-meals').innerText"), /fixture/);
        assert.match(await run("document.querySelector('.friend-progress').innerText"), /2,000 kcal goal/);
        await screen("friend-week-" + label);
        if (width === 320) {
          await run(`for (const [name, size] of Object.entries({xs:24, sm:28, base:30}))
            document.documentElement.style.setProperty('--text-'+name,size+'px')`);
          assert.equal(
            await run("getComputedStyle(document.querySelector('.shared-week')).fontSize"),
            "28px",
          );
          await screen("friend-large-text-" + theme);
          await run(
            "for (const name of ['xs','sm','base']) document.documentElement.style.removeProperty('--text-'+name)",
          );
          await run("window.dispatchEvent(new Event('offline'))");
          await until("!document.querySelector('table')");
          await run("window.dispatchEvent(new Event('online'))");
          await until("document.querySelector('.shared-week')");
          await run(`document.querySelector('[aria-label="Previous week"]').click()`);
          await until(
            "document.querySelector('table') && !document.querySelector('table').innerText.includes('Today')",
          );
          await until("document.querySelector('.friend-meals').innerText.includes('100 kcal')");
          await screen("friend-past-" + theme);
          await press("Today");
          await until("document.querySelector('.friend-progress')?.innerText.includes('On track')");
          await press("Unfriend");
          await until("document.querySelector('.friend-dialog')");
          await screen("friend-unfriend-" + theme);
          await press("Cancel");
        }
        await press("Back to friends");
        await until("document.activeElement?.matches('button.friend-row')");
        if (width === 320) {
          await press("Add friend");
          await until("document.querySelector('.friend-dialog input')");
          await screen("friend-request-" + theme);
          await press("Cancel");
        }
      }
    }
    assert.equal(await run("window.personalReads"), 0);
    if (options.excludeViewer) {
      await run("document.querySelector('button.friend-row').click()");

      await until("document.querySelector('.shared-week')");
      await options.excludeViewer();
      // Let the real browser timer and session revalidation run against Hub.
      const elapsed = await run(`new Promise(resolve => {
        const start = performance.now();
        const timer = setInterval(() => {
          if (!document.querySelector('.shared-week') || performance.now() - start > 16000) {
            clearInterval(timer);
            resolve(performance.now() - start);
          }
        }, 50);
      })`);
      assert.ok(elapsed < 16000);
      await until("document.body.innerText.includes('This history is no longer available.')");
      await send("Page.reload");
      await until("document.querySelector('#nav-journal[aria-current]')");
      assert.equal(await run("document.querySelector('#nav-friends, .shared-week')"), null);
    }
  } finally {
    for (const close of cleanup) await close();
  }
}

export async function checkMealContention(post, date, rounds = 40) {
  const meal = (kcal) => ({
    label: "Synthetic collision",
    items: [{ food: "Soup", portion: "one bowl", kcal }],
    occurred_at: date + "T12:00:00Z",
  });
  const result = { edited: 0, deleted: 0 };
  const readDay = async () => {
    const reply = await post("history", { ending: date, week: false, cursor_time: null, cursor_id: null });
    assert.equal(reply.status, 200);
    return (await reply.json()).total_kcal;
  };
  const before = await readDay();
  for (let i = 0; i < rounds; i++) {
    const created = await post("meal_create", { meal: meal(50) });
    assert.equal(created.status, 200);
    const { id, revision } = await created.json();
    const editMeal = () => post("meal_update", { id, revision, meal: meal(60.125) });
    const deleteMeal = () => post("meal_delete", { id, revision });
    // Alternate the first request so a fast local connection exercises both winners.
    const deleteFirst = i % 2 === 1;
    const replies = await Promise.all(deleteFirst ? [deleteMeal(), editMeal()] : [editMeal(), deleteMeal()]);
    const [edit, remove] = deleteFirst ? replies.reverse() : replies;
    await Promise.all([edit.arrayBuffer(), remove.arrayBuffer()]);
    const statuses = [edit.status, remove.status];
    if (edit.status === 200) {
      assert.deepEqual(statuses, [200, 409]);
      result.edited++;
    } else {
      assert.deepEqual(statuses, [404, 200]);
      result.deleted++;
    }
  }
  assert.equal(await readDay(), before + result.edited * 60.125);
  return result;
}

// A and B are friends. A separate incoming request lets B test Decline.
export async function checkFriendKeyboard(origin, viewer, width) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const cleanup = [];
  try {
    const { send, run, until, size, key } = await chrome({ after: (fn) => cleanup.push(fn) });
    for (const pair of viewer.headers.Cookie.split("; ")) {
      const [name, value] = pair.split("=");
      await send("Network.setCookie", { url: origin, name, value, httpOnly: true });
    }
    await size(width, 800);
    await send("Page.navigate", { url: origin + "/#friends" });
    const active = "document.activeElement";
    const onButton = (text) =>
      active + ".matches('button') && " + active + ".textContent.trim()===" + JSON.stringify(text);
    async function enter(condition) {
      for (let i = 0; i < 24; i++) {
        if (await run("!!(" + condition + ")")) return key("Enter", 13);
        await key("Tab", 9);
      }
      assert.fail("Could not tab to " + condition);
    }
    async function result(text) {
      await until(
        "document.querySelector('button.friend-row:not(:disabled)') && !document.querySelector('.friend-dialog')",
      );
      await until(
        active +
          ".matches('[role=status]') && " +
          active +
          ".textContent.includes(" +
          JSON.stringify(text) +
          ")",
      );
    }
    await until("document.querySelector('button.friend-row')");
    await enter(onButton("Review"));
    await until("document.querySelector('.friend-dialog')");
    await until(onButton("Cancel"));
    assert.match(await run("document.querySelector('.friend-dialog').innerText"), /both journals/);
    await key("Escape", 27);
    await until(onButton("Review"));
    await enter(onButton("Decline"));
    await result("Request declined.");
    await enter(active + ".matches('button.friend-row')");
    await until(active + ".id==='friend-detail'");
    await until("document.querySelectorAll('.shared-week tbody tr').length===7");
    await enter(onButton("Unfriend"));
    await until(onButton("Cancel"));
    await key("Escape", 27);
    await until(onButton("Unfriend"));
    await enter(onButton("Back to friends"));
    await until(active + ".matches('button.friend-row')");
    await key("Enter", 13);
    await until(active + ".id==='friend-detail'");
    await run("history.back()");
    await until(active + ".matches('button.friend-row')");
    assert.equal(await run("location.hash"), "#friends");
  } finally {
    for (const close of cleanup) await close();
  }
}

// Three fresh, independent browser sessions on a disposable Hub.
export async function checkFriendLifecycle(a, b, c) {
  const operation = () => ({ operation_id: crypto.randomUUID() });
  const ref = (id) => ({ ...operation(), id });
  const list = (w) => w("friends_list");
  const name = (name, previous = null) => ({ ...operation(), name, previous });
  const req = (from = "alice", name = "bob") => ({ ...operation(), name, from });
  const send = () => a("friend_request", req());
  const denied = async (w, method, args, status = 404) =>
    assert.equal((await w.post("friend_" + method, args)).status, status, method);
  const hidden = async (id) => {
    for (const w of [a, b, c]) await denied(w, "history", { id, page: 0, ending: null });
  };
  const incoming = async () => {
    const [r] = (await list(b)).incoming;
    assert.equal(r.name, "alice");
    assert.deepEqual((await list(a)).outgoing, [{ id: r.id, name: "bob" }]);
    return r.id;
  };
  await a("friend_username", name("Alice"));
  await b("friend_username", name("BOB"));
  await denied(c, "username", name("ALICE"), 409);
  await c("friend_username", name("carol"));
  await denied(c, "request", req("carol", "carol"), 409);
  await denied(c, "request", req("carol", "missing"), 409);
  await denied(c, "request", req("alice", "bob"), 409);
  assert.deepEqual((await list(c)).outgoing, []);
  await send();
  const original = await incoming();
  await hidden(original);
  for (const w of [a, c]) await denied(w, "accept", ref(original));
  await denied(b, "withdraw", ref(original));
  await denied(a, "decline", ref(original));
  await denied(c, "block", ref(original));
  await a("friend_withdraw", ref(original));
  await denied(b, "accept", ref(original));
  await send();
  const renamed = await incoming();
  await a("friend_username", name("alicia", "alice"));
  await denied(b, "accept", ref(renamed));
  await denied(c, "username", name("alice", "carol"), 409);
  await denied(c, "request", req("carol", "alice"), 409);
  await a("friend_username", name("alice", "alicia"));
  await send();
  const changed = await incoming();
  await b("friend_username", name("bobby", "bob"));
  await denied(b, "accept", ref(changed));
  await denied(c, "username", name("bob", "carol"), 409);
  await denied(a, "request", req(), 409);
  await b("friend_username", name("bob", "bobby"));
  await send();
  const decline = await incoming();
  await b("friend_decline", ref(decline));
  await denied(b, "accept", ref(decline));
  await send();
  const blocked = await incoming();
  await b("friend_block", ref(blocked));
  await hidden(blocked);
  await denied(b, "accept", ref(blocked));
  assert.deepEqual((await list(a)).blocks, []);
  const [block] = (await list(b)).blocks;
  await denied(a, "unblock", ref(block.id));
  await denied(a, "request", req(), 409);
  await b("friend_unblock", ref(block.id));
  await hidden(blocked);
  const attempts = await Promise.all([
    a.post("friend_request", req()),
    b.post("friend_request", req("bob", "alice")),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [200, 409]);
  const [sender, recipient] = attempts[0].ok ? [a, b] : [b, a];
  const [{ id }] = (await list(recipient)).incoming;
  const accept = ref(id);
  await recipient("friend_accept", accept);
  await denied(recipient, "accept", accept);
  await denied(sender, "withdraw", ref(id));

  await denied(c, "history", { id, ending: null, page: 0 });
  await denied(c, "remove", ref(id));
  await denied(c, "block", ref(id));
  await sender("friend_remove", ref(id));
  await hidden(id);
  await b("friend_request", req("bob", "alice"));
  const [fresh] = (await list(a)).incoming;
  assert.notEqual(fresh.id, id);
  await hidden(fresh.id);
  await a("friend_accept", ref(fresh.id));
  await hidden(id);
  await denied(a, "remove", ref(id));
  await a("friend_block", ref(fresh.id));
  await hidden(fresh.id);
  await a("friend_unblock", ref((await list(a)).blocks[0].id));
  await hidden(fresh.id);
  for (let i = 4; i < 10; i++) await denied(c, "request", req("carol", "absent"), 409);
  await denied(c, "request", req("carol", "absent"), 429);
}

// Exercise the dialogs against two actual logins, including a full round
// trip from an unregistered account to a connection and back.
export async function checkFriendDialogs(origin, viewer, other, capture) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const cleanup = [];
  try {
    const { send, run, until, size } = await chrome({ after: (fn) => cleanup.push(fn) });
    for (const pair of viewer.headers.Cookie.split("; ")) {
      const [name, value] = pair.split("=");
      await send("Network.setCookie", { url: origin, name, value, httpOnly: true });
    }
    await size(390, 844);
    await send("Page.navigate", { url: origin + "/#friends" });
    const click = async (text, dialog = false) => {
      const button = `[...document.querySelectorAll('${dialog ? ".friend-dialog" : "main"} button')].find(b=>b.textContent.trim()===${JSON.stringify(text)}&&!b.disabled)`;
      await until(button);
      await run(button + ".click()");
    };
    const fill = async (text) => {
      await until("document.activeElement.matches('.friend-dialog input')");
      await send("Input.insertText", { text });
    };
    const status = (text) => until("document.body.innerText.includes(" + JSON.stringify(text) + ")");
    const screen = async (name) => capture(name, (await send("Page.captureScreenshot")).data);
    await click("Set username");
    await fill("jojo");
    await screen("friend-setup");
    await click("Save username", true);
    await status("@jojo");
    await click("Edit username");
    await until("document.activeElement.matches('.friend-dialog input')");
    await run("document.activeElement.select()");
    await fill("jodie");
    await click("Save username", true);
    await status("@jodie");
    await click("Add friend");
    await fill("@BOB");
    assert.match(await run("document.querySelector('.friend-dialog').innerText"), /including before/);
    await click("Send request", true);
    await status("Outgoing requests");
    await screen("friend-outgoing");
    await click("Withdraw");
    await status("Request withdrawn.");
    const invite = async () => {
      await other("friend_request", { operation_id: crypto.randomUUID(), from: "bob", name: "jodie" });
      await run(`document.querySelector('[aria-label="Refresh friends"]').click()`);
      await status("Incoming requests");
    };
    await invite();
    await click("Review");
    await status("Accept request from @bob?");
    await until("document.querySelector('.friend-dialog .teddy-dialog-footer button:last-child:enabled')");
    await screen("friend-accept");
    await click("Accept request", true);
    await until("document.querySelector('button.friend-row')");
    await run("document.querySelector('button.friend-row').click()");
    await status("No logs today");
    await status("No goal set");
    await screen("friend-empty");
    await other("friend_username", { operation_id: crypto.randomUUID(), previous: "bob", name: "robert" });
    // Request another week to exercise the same revalidation as the open-view timer.
    await run(`document.querySelector('[aria-label="Previous week"]').click()`);
    await status("@robert");
    await until("document.querySelectorAll('.shared-week tbody tr').length === 7");
    assert.doesNotMatch(await run("document.body.innerText"), /no longer available/);
    await screen("friend-renamed");
    await click("Unfriend");
    await click("Unfriend", true);
    await status("Unfriended.");
    await other("friend_username", { operation_id: crypto.randomUUID(), previous: "robert", name: "bob" });
    await invite();
    await click("Block");
    await click("Block", true);
    await status("Blocked (1)");
    await run("document.querySelector('.friends summary').click()");
    await screen("friend-blocked");
    await click("Unblock");
    await click("Unblock", true);
    await status("Unblocked.");
    assert.deepEqual((await other("friends_list")).outgoing, []);
  } finally {
    for (const close of cleanup) await close();
  }
}

// Alice and Bob are connected. Alice has two pages of meals in the preceding week.
// Let the real revalidation timer observe remote changes without a viewer click.
export async function checkFriendRename(origin, viewer, owner, capture) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const [{ id }] = (await viewer("friends_list")).friends;
  const cleanup = [];
  const button = (label) =>
    `[...document.querySelectorAll('.friend-detail button')].find(b => b.textContent.trim() === '${label}')`;
  try {
    const pages = await Promise.all(
      [390, 1280].map(async (width) => {
        const { send, run, until, size, key } = await chrome({ after: (fn) => cleanup.push(fn) });
        for (const pair of viewer.headers.Cookie.split("; ")) {
          const [name, value] = pair.split("=");
          await send("Network.setCookie", { url: origin, name, value, httpOnly: true });
        }
        await size(width, 800);
        await send("Page.navigate", { url: origin + "/#friends" });
        await until("document.querySelector('button.friend-row')");
        await run("document.querySelector('button.friend-row').click()");
        await until("document.querySelector('#previous-week')");
        await run("document.querySelector('#previous-week').click()");
        await until(button("Next meals"));
        await run(button("Next meals") + ".click()");
        await until("document.querySelector('.friend-meals')?.innerText.includes('Page 2')");
        const action = width === 390 ? "Unfriend" : "Block";
        await run(button(width === 390 ? "Previous meals" : "Unfriend") + ".focus()");
        await run("window.originalFocus = document.activeElement; scrollTo(0, 120)");
        const position = await run("scrollY");
        assert.ok(position > 0);
        const week = await run("document.querySelector('caption').innerText");
        return { width, send, run, until, key, position, week, action };
      }),
    );
    const check = async (state, condition) =>
      Promise.all(
        pages.map(async (page) => {
          const start = Date.now();
          while (!(await page.run(condition))) {
            assert.ok(Date.now() - start < 16000, state + " at " + page.width);
            await new Promise((resolve) => setTimeout(resolve, 100));
          }
          await capture(state + "-" + page.width, (await page.send("Page.captureScreenshot")).data);
        }),
      );
    for (const [previous, name] of [
      ["alice", "alicia"],
      ["alicia", "ally"],
    ]) {
      await owner("friend_username", { operation_id: crypto.randomUUID(), previous, name });
      await check(name, `document.querySelector('.friend-detail h2')?.innerText === '@${name}'`);
      for (const { run, until, key, position, week, action } of pages) {
        assert.equal(await run("document.querySelector('caption')?.innerText"), week);
        assert.match(await run("document.querySelector('.friend-meals').innerText"), /Page 2/);
        assert.doesNotMatch(await run("document.body.innerText"), /no longer available/);
        assert.ok(
          await run("document.querySelector('.friend-detail h2').closest('[aria-live=polite]') !== null"),
        );
        if (name === "alicia") {
          assert.ok(await run("document.activeElement === window.originalFocus"));
          assert.equal(await run("scrollY"), position);
          await run(button(action) + ".focus()");
          await key("Enter", 13);
          await until("document.querySelector('.friend-dialog')?.innerText.includes('@alicia')");
        } else {
          await until(
            "!document.querySelector('.friend-dialog') && document.activeElement === " + button(action),
          );
          assert.match(await run("document.body.innerText"), new RegExp(action + " canceled"));
        }
      }
    }
    await owner("friend_remove", { operation_id: crypto.randomUUID(), id });
    await check(
      "revoked",
      `!document.querySelector('.friend-meals, .shared-week') &&
      document.body.innerText.includes('This history is no longer available.')`,
    );
  } finally {
    for (const close of cleanup) await close();
  }
}
