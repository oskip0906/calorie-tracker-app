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
        await press("View history");
        await until("document.querySelectorAll('.shared-week tbody tr').length===7");
        assert.equal(await run("location.hash"), "#friends");
        assert.equal(await run("document.querySelectorAll('table button, table a').length"), 0);
        assert.match(await run("document.querySelector('table').innerText"), /Today so far/);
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
          await until(button("View history"));
          assert.equal(await run("document.querySelector('table')===null"), true);
          await press("Share my week");
          await until("document.querySelectorAll('.friend-dialog table tbody tr').length===7");
          await screen("friend-consent-" + theme);
          await press("Cancel");
        }
        await press("Back to friends");
        await until("document.activeElement?.matches('button.friend-row')");
        if (width === 320) {
          await press("Enter code");
          await until("document.querySelector('.friend-dialog input')");
          await screen("friend-enter-code-" + theme);
          await press("Cancel");
        }
      }
    }
    assert.equal(await run("window.personalReads"), 0);
    if (options.excludeViewer) {
      await run("document.querySelector('button.friend-row').click()");
      await press("View history");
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

// Three fresh synthetic profiles, each using the browserFlow signIn helper.
export async function checkFriendLifecycle(a, b, c) {
  const operation = () => ({ operation_id: crypto.randomUUID() });
  const state = (who) => who("friends_list");
  const invite = (who, replace = null) =>
    who("friend_invite_create", { ...operation(), name: "Maya", replace });
  const submit = async (who, code) => {
    const receipt = await who("friend_request", { ...operation(), name: "Lee", code });
    assert.deepEqual(Object.keys(receipt).sort(), ["id", "phrase"]);
    return receipt;
  };
  const decide = (who, id, decision) => who("friend_decide", { ...operation(), id, decision });
  const hidden = async (who, id) => assert.equal((await who.post("friend_history", { id })).status, 404);
  const first = await invite(a);
  const second = await invite(a, first.id);
  await submit(b, first.code);
  await submit(a, second.code);
  await submit(c, "Z".repeat(32));
  assert.deepEqual((await state(a)).requests, []);
  const pending = await submit(b, second.code);
  await b("friend_withdraw", { ...operation(), id: pending.id });
  await submit(c, second.code);
  assert.deepEqual((await state(a)).requests, []);
  const third = await invite(a, second.id);
  const claims = await Promise.all([submit(b, third.code), submit(c, third.code)]);
  const requests = (await state(a)).requests;
  assert.equal(requests.length, 1);
  assert.ok(claims.some((r) => r.id === requests[0].id && r.phrase === requests[0].phrase));
  await decide(a, requests[0].id, "decline");
  await submit(b, third.code);
  assert.deepEqual((await state(a)).requests, []);

  const fourth = await invite(a);
  const request = await submit(b, fourth.code);
  await decide(a, request.id, "block");
  const block = (await state(a)).blocks[0];
  assert.equal(block.name, "Lee");
  assert.deepEqual((await state(b)).blocks, []);
  const stale = await invite(b);
  await submit(a, stale.code);
  await a("friend_unblock", { ...operation(), id: block.id });
  assert.deepEqual((await state(b)).requests, []);
  await b("friend_invite_cancel", { ...operation(), id: stale.id });

  const fresh = await invite(a);
  await decide(a, (await submit(b, fresh.code)).id, "accept");
  const [friend] = (await state(a)).friends;
  assert.ok(!friend.outgoing && !friend.incoming);
  const { id, version } = friend;
  await hidden(b, id);
  const firstPreview = await a("friend_preview", { id });
  await a("profile_set", { timezone: "Pacific/Kiritimati" });
  const share = { ...operation(), id, version, on: true, proof: firstPreview.proof };
  assert.equal((await a.post("friend_share", share)).status, 409);
  await hidden(b, id);
  const preview = await a("friend_preview", { id });
  await a("friend_share", { ...share, proof: preview.proof });
  assert.deepEqual((await b("friend_history", { id })).days, preview.days);
  await hidden(c, id);
  const [live] = (await state(a)).friends;
  const stop = { ...operation(), id, version: live.version, on: false };
  assert.equal(
    (await a.post("friend_invite_create", { ...operation(), name: "Maya", replace: null })).status,
    429,
  );
  await a("friend_share", stop);
  await hidden(b, id);
  assert.equal((await a.post("friend_share", { ...share, proof: preview.proof })).status, 409);
  await hidden(b, id);
}

// Run against the real journal gateway before sharing, while publishing, and
// while publication is paused. Both requests use the same initial revision.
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

// A has shared with B. A separate incoming request lets B test Decline.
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
    await enter(onButton("Decline"));
    await result("Request closed.");
    await enter(active + ".matches('button.friend-row')");
    await until(active + ".id==='friend-detail'");
    await enter(onButton("View history"));
    await until("document.querySelectorAll('.shared-week tbody tr').length===7");
    await until(active + ".matches('[role=region]') && " + active + ".querySelector('.shared-week')");
    await enter(onButton("Share my week"));
    await until(onButton("Cancel"));
    await key("Escape", 27);
    await until(onButton("Share my week"));
    await key("Enter", 13);
    await until(onButton("Cancel"));
    await until("document.querySelector('.friend-dialog .teddy-dialog-footer button:last-child:enabled')");
    await enter(onButton("Share with Maya"));
    await result("Your week is shared.");
    await enter(onButton("Stop sharing"));
    await result("Sharing stopped.");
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
