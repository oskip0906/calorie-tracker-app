// Called with three independent synthetic sessions on the disposable Hub.
import assert from "node:assert/strict";
import { chrome } from "../browser/chrome.mjs";

const write = () => ({ operation_id: crypto.randomUUID() });
const list = (w) => w("friends_list");
const join = (w, name, previous = null) => w("friend_username", { ...write(), name, previous });
const leave = async (w) => ({ ...write(), membership: (await list(w)).membership });
const request = (w, from, name) => w("friend_request", { ...write(), name, from });
const act = (w, kind, id) => w("friend_" + kind, { ...write(), id });
const deny = async (w, kind, input, status = 409) =>
  assert.equal((await w.post("friend_" + kind, input)).status, status, kind);
const empty = { username: null, membership: null, incoming: [], outgoing: [], friends: [], blocks: [] };

export async function checkLeave(a, b, c, id, setPilot, restore, verifyCopies) {
  const stale = await leave(a);
  await join(a, "alicia", "alice");
  await join(a, "alice", "alicia");
  await deny(a, "leave", stale);
  const removal = await leave(a);
  await deny(b, "leave", removal);
  await request(c, "jojo", "alice");
  const pending = (await list(a)).incoming[0].id;
  await request(b, "bob", "jojo");
  const unrelated = await list(b);
  const goal = await a("goal_get");
  // Even connections hidden from the current pilot are closed.
  setPilot("a", "c");
  await a("friend_leave", removal);
  assert.deepEqual(await list(a), empty);
  await restore();
  await deny(a, "leave", removal);
  assert.deepEqual(await list(b), { ...unrelated, friends: [] });
  assert.deepEqual((await list(c)).outgoing, []);
  await deny(a, "accept", { ...write(), id: pending }, 404);
  await deny(b, "history", { id, ending: null, page: 0 }, 404);
  assert.deepEqual(await a("goal_get"), goal);
  await verifyCopies(false);
  for (const name of ["alice", "alicia"]) await deny(c, "username", { ...write(), name, previous: "jojo" });
  await deny(b, "request", { ...write(), from: "bob", name: "alice" });
  await a("goal_set", { version: goal.version, kcal: 1920 });
  await verifyCopies(false, true);
  await join(a, "alice");
  await verifyCopies(true);
  assert.deepEqual((await list(a)).friends, []);
  assert.deepEqual((await list(a)).incoming, []);
  await deny(a, "leave", removal);
  await deny(a, "leave", { ...removal, ...write() });
  await deny(b, "history", { id, ending: null, page: 0 }, 404);
  await request(a, "alice", "bob");
  const fresh = (await list(b)).incoming[0].id;
  assert.notEqual(fresh, id);
  await act(b, "accept", fresh);
  const report = await b("friend_history", { id: fresh, ending: null, page: 0 });
  assert.equal(report.goal, 1920);
  assert.equal(report.logged, 68);
  await act(a, "block", fresh);
  const block = (await list(a)).blocks[0];
  await request(a, "alice", "jojo");
  const sent = (await list(a)).outgoing[0].id;
  await a("friend_leave", await leave(a));
  await deny(c, "accept", { ...write(), id: sent }, 404);
  assert.deepEqual((await list(c)).incoming, [{ name: "bob", id: unrelated.outgoing[0].id }]);
  assert.deepEqual((await list(a)).blocks, [block]);
  assert.deepEqual((await list(b)).blocks, []);
  await join(a, "alicia");
  await deny(b, "request", { ...write(), from: "bob", name: "alicia" });
  await b("friend_leave", await leave(b));
  assert.deepEqual((await list(a)).blocks, [block]);
  await join(b, "bobby");
  await deny(a, "request", { ...write(), from: "alicia", name: "bobby" });
  await deny(b, "request", { ...write(), from: "bobby", name: "alicia" });
  await b("friend_leave", await leave(b));
  await act(a, "unblock", block.id);
  assert.deepEqual((await list(a)).blocks, []);
  await join(b, "bob");
  await request(b, "bob", "alicia");
  await act(a, "accept", (await list(a)).incoming[0].id);
  await a("friend_leave", await leave(a));
  assert.deepEqual((await list(b)).friends, []);
}

export async function checkLeaveDialog(origin, owner, width, revoke, capture) {
  assert.equal(new URL(origin).hostname, "127.0.0.1");
  const cleanup = [];
  try {
    const { send, run, until, size, key } = await chrome({ after: (fn) => cleanup.push(fn) });
    for (const pair of owner.headers.Cookie.split("; ")) {
      const [name, value] = pair.split("=");
      await send("Network.setCookie", { url: origin, name, value, httpOnly: true });
    }
    await size(width, 800);
    await send("Page.navigate", { url: origin + "/#friends" });
    const button = (text, dialog = false) =>
      `[...document.querySelectorAll('${dialog ? ".friend-dialog" : ".friends"} button:enabled')].find(b=>b.textContent.trim()===${JSON.stringify(text)})`;
    const press = async (text, dialog = false) => {
      const target = button(text, dialog);
      await until(target);
      await run(target + ".focus()");
      await key("Enter", 13);
    };
    const shown = (text) => until("document.body?.innerText.includes(" + JSON.stringify(text) + ")");
    const dialogText = () =>
      run(
        "document.getElementById(document.querySelector('.friend-dialog').getAttribute('aria-describedby')).innerText",
      );
    const screen = async (name) => {
      await run("document.fonts.ready.then(()=>true)");
      assert.ok(await run("document.documentElement.scrollWidth<=innerWidth"));
      assert.ok(
        await run(
          "!document.querySelector('.friend-dialog') || document.querySelector('.friend-dialog').scrollWidth <= document.querySelector('.friend-dialog').clientWidth",
        ),
      );
      await capture(name + "-" + width, (await send("Page.captureScreenshot")).data);
    };
    const confirm = async () => {
      await press("Remove username");
      await until("document.activeElement.matches('.friend-cancel')");
      await until(button("Remove username", true));
      assert.match(await dialogText(), /ends all friendships.*incoming and outgoing/s);
      assert.match(await dialogText(), /journal and goal stay unchanged/);
      assert.equal(await run(button("Remove username", true) + ".dataset.variant"), "destructive");
    };
    const status = (text) =>
      until(
        `document.activeElement.matches('[role=status]') && document.activeElement.innerText.includes(${JSON.stringify(text)})`,
      );
    await shown("@alice");
    if (revoke) {
      await shown("History is paused");
      assert.ok(!(await run("!!" + button("Edit username"))));
    } else {
      await press("Edit username");
      await until("document.activeElement.matches('.friend-dialog input')");
      assert.match(await dialogText(), /full history.*redacted copy/s);
      await screen("edit");
      await key("Escape", 27);
      await until("!document.querySelector('.friend-dialog')");
    }
    await screen("before");
    await confirm();
    await screen("confirm");
    await key("Escape", 27);
    await until("document.activeElement===" + button("Remove username"));
    if (!revoke) {
      await confirm();
      await join(owner, "alicia", "alice");
      await press("Remove username", true);
      await status("Nothing was removed");
      await shown("@alicia");
    }
    await confirm();
    await press("Remove username", true);
    await status("Username removed.");
    await shown("Your friends (0)");
    assert.deepEqual(await list(owner), empty);
    await screen("removed");
    if (!revoke) {
      await press("Set username");
      await until("document.activeElement.matches('.friend-dialog input')");
      assert.match(await dialogText(), /full history.*redacted copy/s);
      await send("Input.insertText", { text: "alice" });
      await screen("rejoin");
      await press("Save username", true);
      await status("Username saved.");
      await shown("@alice");
      assert.deepEqual((await list(owner)).friends, []);
    }
  } finally {
    for (const close of cleanup) await close();
  }
}
