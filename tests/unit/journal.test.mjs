import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// Use the project's TSX pipeline without a listener, file watcher or browser dependency.
const vite = await createServer({
  configFile: false,
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { DailyEstimates, MealList, Summary, DateControls } = await vite.ssrLoadModule("/src/web/Meals.tsx");
const { makeDraft, occurrences, prepare } = await vite.ssrLoadModule("/src/web/draft.ts");
const { readPage, shift } = await vite.ssrLoadModule("/src/web/history.ts");
const { Review } = await vite.ssrLoadModule("/src/web/ui.tsx");
const { Editor } = await vite.ssrLoadModule("/src/web/Editor.tsx");
const { captureAuthorization, authorizationTicket, clearAuthorization } =
  await vite.ssrLoadModule("/src/web/Access.tsx");
const { Agents, Consent } = await vite.ssrLoadModule("/src/web/Connections.tsx");
const render = (component, props) => renderToStaticMarkup(createElement(component, props));

const zone = "America/Toronto";
const day = "2026-11-01";
const entry = {
  id: "a",
  label: "Toast & jam",
  day,
  revision: 1,
  occurred_at: day + "T01:30:42.123456-05:00",
  items: [
    { food: "Toast", portion: "1 slice", kcal: 90.125 },
    { food: "Jam", portion: "1 tsp", kcal: 10.375 },
  ],
  notes: "Test <b>note</b>",
  total_kcal: 100.5,
};
const period = {
  timezone: zone,
  version: "one",
  total_kcal: 201,
  meals: [entry],
  has_more: true,
  days: [{ day, count: 2, total_kcal: 201 }],
};

test("the day uses full totals, labels estimates and exposes named controls without interpreting meal text", () => {
  const summary = render(Summary, { data: period, day, week: false });
  assert.match(summary, /Estimated total/);
  assert.match(summary, />201<\/strong>/);
  assert.match(summary, /2 meals/);
  const meals = render(MealList, { data: period, expanded: ["a"] });
  assert.match(meals, /<details[^>]* open=""/);
  assert.match(meals, /About 101 kilocalories/);
  assert.match(meals, /aria-label="Edit Toast &amp; jam"/);
  assert.match(meals, /aria-label="Delete Toast &amp; jam"/);
  assert.match(meals, /&lt;b&gt;note&lt;\/b&gt;/);
  assert.match(meals, /Load more · 1 of 2/);
  assert.doesNotMatch(meals, /<img| style=/);
  const empty = {
    ...period,
    meals: [],
    days: [{ day, count: 0, total_kcal: null }],
    total_kcal: null,
    has_more: false,
  };
  assert.match(render(Summary, { data: empty, day }), /No meals yet/);
  assert.match(render(MealList, { data: empty, expanded: [] }), /Add meal.*Connect an agent/);
});

test("one captioned week table distinguishes zero from missing and scales even sub-kcal days", () => {
  const end = "2027-01-02";
  const totals = [null, 0, 0.25, 0.5, null, null, null];
  const data = {
    ...period,
    days: totals.map((total_kcal, i) => ({
      day: shift(end, i - 6),
      count: total_kcal == null ? 0 : 1,
      total_kcal,
    })),
    total_kcal: 0.75,
  };
  const html = render(DailyEstimates, { data });
  assert.match(html, /<caption>Daily estimates<\/caption>/);
  assert.equal(html.match(/scope="row"/g).length, 7);
  assert.match(html, /aria-label="Open Sun, Dec 27, 2026"/);
  assert.match(html, /<td>No entries<\/td>/);
  assert.match(html, /<td>1<\/td><td class="track" aria-hidden="true"><\/td><td>0<\/td>/);
  assert.match(html, /<rect width="50%"/);
  assert.match(html, /<rect width="100%"/);
  assert.doesNotMatch(html, / style=/);
  assert.match(render(Summary, { data, day: end, week: true }), /Dec 27, 2026 – Jan 2, 2027 · 3 meals/);
  assert.match(render(DateControls, { day: end, week: true }), /Previous week.*Choose end date.*Next week/);
  assert.equal(shift(day, -7), "2026-10-25");
  assert.equal(shift("2026-03-08", 1), "2026-03-09");
});

test("failed pages reuse both cursor fields and cannot mix different versions or zones", async () => {
  const requests = [];
  const next = { ...period, meals: [{ ...entry, id: "b" }], has_more: false };
  const replies = [null, next, { ...next, version: "two" }, { ...next, timezone: "UTC" }, period];
  const db = {
    async rpc(op, input) {
      assert.equal(op, "history");
      requests.push(input);
      const data = replies.shift();
      return { error: !data, data };
    },
  };
  await assert.rejects(readPage(db, day, false, period));
  const joined = await readPage(db, day, false, period);
  assert.deepEqual(requests[0], {
    ending: day,
    week: false,
    cursor_id: entry.id,
    cursor_time: entry.occurred_at,
  });
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(
    joined.meals.map((m) => m.id),
    ["a", "b"],
  );
  assert.equal(joined.total_kcal, period.total_kcal);
  assert.equal(joined.has_more, false);
  assert.equal(await readPage(db, day, false, period), "changed");
  assert.equal(await readPage(db, day, false, period), "changed");
  await readPage(db, day, true);
  assert.deepEqual(requests.at(-1), { ending: day, week: true, cursor_time: null, cursor_id: null });
});

test("draft review keeps exact instants and supplied decimals, and handles skipped and repeated times", () => {
  const draft = makeDraft(entry, day, zone);
  draft.items[0].portion = "2 slices";
  const revised = prepare(draft, occurrences(draft, entry, zone));
  assert.equal(revised.occurred_at, entry.occurred_at);
  assert.deepEqual(revised.items[0], { food: "Toast", portion: "2 slices", kcal: 90.125 });
  const review = render(Review, { meal: revised, zone });
  assert.match(review, /01:30:42.123456 America\/Toronto \(UTC-05:00\)/);
  assert.match(review, /90.125 kcal.*10.375 kcal.*About 101 kilocalories/);
  const fold = occurrences(draft, null, zone);
  assert.equal(prepare(draft, fold).field, "offset");
  assert.equal(prepare({ ...draft, choice: fold[1] }, fold).occurred_at, day + "T01:30:00-05:00");
  const gap = { ...draft, day: "2026-03-08", time: "02:30" };
  assert.equal(prepare(gap, occurrences(gap, entry, zone)).field, "time");
});

test("the editor validates Unicode length and decimal input at the first offending field", () => {
  const draft = makeDraft(entry, day, zone);
  const options = occurrences(draft, entry, zone);
  const food = draft.items[0];
  for (const kcal of ["", "-1", "1e3", "0.0000", "100000.001", "Infinity"]) {
    assert.equal(prepare({ ...draft, items: [food, { ...food, kcal }] }, options).field, "kcal1");
  }
  assert.equal(prepare({ ...draft, items: [{ ...food, food: "", kcal: "" }] }, options).field, "food0");
  assert.equal(prepare({ ...draft, label: "🍎".repeat(200) }, options).label, "🍎".repeat(200));
  assert.equal(prepare({ ...draft, label: "🍎".repeat(201) }, options).field, "label");
  assert.equal(prepare({ ...draft, notes: "www.example.invalid" }, options).field, "notes");
  const html = render(Editor, { entry, zone, date: day, online: true });
  assert.match(html, /aria-label="Est. kcal for food 2"/);
  assert.match(html, /aria-label="Remove food 1"/);
  assert.match(html, /type="submit" form="meal-form"[^>]*>Review changes/);
  assert.doesNotMatch(html, /Save changes/);
  const deletion = render(Editor, { entry, zone, date: day, online: true, remove: true });
  assert.match(
    deletion,
    /Delete meal\?.*Toast &amp; jam.*data-first="true".*Cancel.*type="button"[^>]*disabled="">Delete meal/,
  );
  assert.doesNotMatch(deletion, /type="submit"/);
});

test("authorization ticket is saved and removed from the fragment", () => {
  const saved = new Map();
  globalThis.sessionStorage = {
    setItem: (key, value) => saved.set(key, value),
    getItem: (key) => saved.get(key),
    removeItem: (key) => saved.delete(key),
  };
  globalThis.location = { hash: "#authorize=abc.def_123", pathname: "/", search: "" };
  let replaced;
  globalThis.history = {
    state: null,
    replaceState: (_state, _title, path) => {
      replaced = path;
    },
  };
  captureAuthorization();
  assert.equal(saved.get("authorization-ticket"), "abc.def_123");
  assert.equal(replaced, "/");
  location.hash = "";
  assert.equal(authorizationTicket(), "abc.def_123");
  location.search = "?signin=failed";
  captureAuthorization();
  assert.equal(authorizationTicket(), "");
  location.search = "";
  location.hash = "#authorize=new.ticket";
  sessionStorage.setItem = () => {
    throw Error("storage denied");
  };
  captureAuthorization();
  assert.equal(authorizationTicket(), "new.ticket");
  sessionStorage.removeItem = sessionStorage.getItem = sessionStorage.setItem;
  clearAuthorization();
  location.hash = "";
  assert.equal(authorizationTicket(), "");
});

function renderAgents(url) {
  const previous = globalThis.location;
  try {
    globalThis.location = new URL(url);
    return render(Agents, { db: { revokedConnections: new Set() }, zone, online: true, ticket: "" });
  } finally {
    globalThis.location = previous;
  }
}

test("Claude setup and manual copy use only the current origin and the MCP path", () => {
  for (const host of ["journal.example", "preview-42.example:8443"]) {
    const html = renderAgents(`https://user:password@${host}/private?token=secret#authorize=ticket`);
    const server = `https://${host}/mcp`;
    const link = html.match(/href="(https:\/\/claude\.ai\/[^"]+)"/)?.[1].replaceAll("&amp;", "&");
    assert.equal(
      link,
      "https://claude.ai/customize/connectors?modal=add-custom-connector" +
        "&connectorName=Calorie%20Tracker&connectorUrl=" + encodeURIComponent(server),
    );
    assert.ok(html.includes(`value="${server}"`));
    assert.doesNotMatch(html, /user:|password|private|secret|authorize=|ticket/);
    assert.match(html, /Set up in Claude.*Register automatically.*sign-in clears.*Copy link/);
    assert.match(html, /target="_blank" rel="noopener noreferrer"/);
    assert.match(html, /ChatGPT web.*Plugins.*Add custom MCP server.*Access varies/);
    assert.match(html, /https:\/\/gemini\.google\.com\/apps.*Custom apps.*US users 18\+.*personal Google Account/);
  }
});

test("local and insecure addresses retain a labeled copy field without a Claude install link", () => {
  for (const origin of [
    "http://journal.example", "http://localhost:5173", "https://localhost", "https://dev.localhost",
    "https://127.0.0.1:3000", "https://[::1]", "https://192.168.1.2",
  ]) {
    const html = renderAgents(origin);
    assert.doesNotMatch(html, /claude\.ai|Set up in Claude/);
    assert.match(html, /public HTTPS address.*Local MCP server URL/);
    assert.ok(html.includes(`value="${origin}/mcp"`));
  }
});

test("consent names the unverified agent, the destination, local expiry and only the three permitted actions", () => {
  const pending = {
    ongoing: false,
    client_name: "<b>Client</b>",
    redirect_uri: "https://agent.example/callback?x=1&y=2",
    expires_at: "2026-11-01T06:30:00Z",
  };
  const expiry = Date.parse(pending.expires_at);
  const props = { pending, zone, now: expiry - 1, online: true, busy: "" };
  const consent = render(Consent, props);
  assert.match(
    consent,
    /&lt;b&gt;Client&lt;\/b&gt;.*Unverified.*https:\/\/agent.example\/callback\?x=1&amp;y=2/,
  );
  assert.match(consent, /Nov 1, 2026 · 01:30:00 America\/Toronto \(UTC-05:00\)/);
  assert.deepEqual(
    [...consent.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1]),
    [
      "Read your meal history and daily goal, if set",
      "Create meals you confirm in the agent",
      "Check whether a meal was saved",
    ],
  );
  assert.match(consent, /disabled="">Cancel request.*disabled="">Allow for 24 hours/);
  assert.match(render(Consent, { ...props, busy: "cancel" }), /Canceling….*Allow for 24 hours/);
  assert.match(render(Consent, { ...props, busy: "approve" }), /Cancel request.*Connecting…/);
  assert.doesNotMatch(consent, /type="submit"|Request expired|Reconnect to respond/);
  assert.match(render(Consent, { ...props, now: expiry }), /Request expired/);
  assert.match(render(Consent, { ...props, online: false }), /Reconnect to respond/);
  const ongoing = { ...props, pending: { ...pending, ongoing: true } };
  assert.match(render(Consent, ongoing), /Allow until revoked/);
  assert.match(render(Consent, ongoing), /Access renews automatically and lasts until you revoke it/);
  assert.doesNotMatch(render(Consent, ongoing), /For the next 24 hours|Allow for 24 hours/);
  assert.match(render(Consent, { ...ongoing, busy: "approve_ongoing" }), /Connecting…/);
});
