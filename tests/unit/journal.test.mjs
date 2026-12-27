import assert from "node:assert/strict";
import { after, test } from "node:test";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { createServer } from "vite";

// Use the project's TSX pipeline without a listener, file watcher or browser dependency.
const vite = await createServer({
  server: { middlewareMode: true, hmr: false, ws: false, watch: null },
  optimizeDeps: { noDiscovery: true },
});
after(() => vite.close());
const { DayLog, Recent } = await vite.ssrLoadModule("/src/web/DayLog.tsx");
const { WeekChart, WeekDays, WeekSummary } = await vite.ssrLoadModule("/src/web/WeekLog.tsx");
const { DateNav, DateTitle } = await vite.ssrLoadModule("/src/web/DateNav.tsx");
const { DaySummary } = await vite.ssrLoadModule("/src/web/Goal.tsx");
const { toCsv } = await vite.ssrLoadModule("/src/web/exportWeek.ts");
const { recentEntries, recentFoods } = await vite.ssrLoadModule("/src/web/foods.ts");
const { daySummary, weekSummary } = await vite.ssrLoadModule("/src/web/progress.ts");
const { inspect, makeDraft, occurrences, parseTime, prepare, repeatDraft, unfinished } = await vite.ssrLoadModule("/src/web/draft.ts");
const { readPage, shift } = await vite.ssrLoadModule("/src/web/history.ts");
const { Review } = await vite.ssrLoadModule("/src/web/ui.tsx");
const { FoodForm } = await vite.ssrLoadModule("/src/web/FoodForm.tsx");
const { captureAuthorization, authorizationTicket, clearAuthorization } =
  await vite.ssrLoadModule("/src/web/authorization.ts");
const { Agents, ConsentActions, ConsentDetails } = await vite.ssrLoadModule("/src/web/Agents.tsx");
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
const singleEntry = {
  id: "s",
  label: "Banana",
  day,
  revision: 1,
  occurred_at: day + "T09:15:00-05:00",
  items: [{ food: "Banana", portion: "1 medium", kcal: 105 }],
  notes: "",
  total_kcal: 105,
};
const period = {
  timezone: zone,
  version: "one",
  total_kcal: 205.5,
  meals: [entry, singleEntry],
  has_more: true,
  days: [{ day, count: 3, total_kcal: 205.5 }],
};

test("the day uses full totals, renders flat single foods and expandable multi-item entries", () => {
  const summary = render(DaySummary, { total: 205.5, count: 3, goal: { kcal: null, version: null } });
  assert.match(summary, /aria-label="Daily total"/);
  assert.match(summary, />206<\/strong>/);
  assert.match(summary, /3 entries/);
  const props = {
    data: period,
    expanded: ["a"],
    disabled: false,
    adding: null,
    editing: null,
    toggle() {},
    add() {},
    more() {},
    edit() {},
    repeat() {},
    remove() {},
  };
  const meals = render(DayLog, props);
  assert.match(meals, /aria-expanded="true"/);
  assert.match(meals, /About 101 kilocalories/);
  assert.match(meals, /aria-label="Actions for Toast &amp; jam"/);
  assert.match(meals, /aria-label="Actions for Banana"/);
  assert.match(meals, /&lt;b&gt;note&lt;\/b&gt;/);
  assert.match(meals, /Load more · 2 of 3/);
  const empty = {
    ...period,
    meals: [],
    days: [{ day, count: 0, total_kcal: null }],
    total_kcal: null,
    has_more: false,
  };
  assert.match(
    render(DayLog, { ...props, data: empty }),
    /No entries for this day.*Add food/,
  );
});

test("the daily summary derives its total, difference and bar from the same figures", () => {
  for (const [total, goal, expected] of [
    [1463, 2100, { logged: "1,463", difference: "637", over: false, percent: 70 }],
    [0, 2100, { logged: "0", difference: "2,100", over: false, percent: 0 }],
    [2100, 2100, { logged: "2,100", difference: "0", over: false, percent: 100 }],
    [2300, 2100, { logged: "2,300", difference: "200", over: true, percent: 110 }],
    [1463, null, { logged: "1,463", difference: null, over: false, percent: 0 }],
    [null, 2100, { logged: null, difference: null, over: false, percent: 0 }],
    // Rounded figures still add up, and near misses are never shown as reached.
    [1462.5, 2100, { logged: "1,463", difference: "637", over: false, percent: 70 }],
    [2099.6, 2100, { logged: "2,099.6", difference: "0.4", over: false, percent: 99 }],
    [2100.4, 2100, { logged: "2,100.4", difference: "0.4", over: true, percent: 101 }],
  ])
    assert.deepEqual(daySummary(total, goal), expected);

  const view = (total, kcal, count = 4) => render(DaySummary, { total, count, goal: { kcal, version: "v" } });
  const below = view(1463, 2100);
  assert.match(below, /637<\/strong> kcal left.*4 entries.*Goal <strong>2,100/);
  assert.match(below, /aria-valuetext="1,463 of 2,100 kcal logged, 70%"/);
  assert.match(below, /aria-valuemax="2100"[^>]*aria-valuenow="1463"[^>]*role="meter"/);
  assert.match(view(2300, 2100), /200<\/strong> kcal over goal.*aria-valuenow="2100"/);
  assert.match(view(2100, 2100), />0<\/strong> kcal left.*aria-valuenow="2100"/);
  assert.match(view(0, 2100, 1), />0<\/strong>.*2,100<\/strong> kcal left.*aria-valuenow="0".*1 entry/);
  const unset = view(1463, null);
  assert.match(unset, /Set daily goal/);
  assert.doesNotMatch(unset, /role="meter"|%|NaN/);
  const unlogged = view(null, 2100, 0);
  assert.match(unlogged, /aria-valuetext="Not logged"/);
  assert.doesNotMatch(unlogged, />0<|kcal left|entries/);
  assert.match(render(DaySummary, { total: 5, count: 1, goal: null }), /Goal unavailable.*Retry/);
});

test("the weekly average covers logged days only, including a recorded zero", () => {
  const days = (...totals) => totals.map((total_kcal) => ({ total_kcal }));
  const fixture = { days: days(null, null, 2280, null, 1600, 1510, 1463), total_kcal: 6853 };
  assert.deepEqual(weekSummary(fixture), { logged: 4, average: 1713.25 });
  assert.deepEqual(weekSummary({ days: days(0, 100), total_kcal: 100 }), { logged: 2, average: 50 });
  assert.deepEqual(weekSummary({ days: days(null, null), total_kcal: null }), { logged: 0, average: null });
});

test("the form separates unfinished fields from wrong ones and reads 24-hour times", () => {
  const draft = { ...makeDraft(null, day, zone), time: "12:00" };
  const errorsFor = (change) => inspect({ ...draft, ...change }, occurrences({ ...draft, ...change }, null, zone));
  assert.deepEqual([...errorsFor({}).errors.keys()], ["food0", "kcal0"]);
  assert.ok(unfinished(draft, "food0"));
  const typing = { items: [{ food: "Tea", portion: "", kcal: "12." }] };
  assert.ok(unfinished({ ...draft, ...typing }, "kcal0"));
  const wrong = { items: [{ food: "www.example.invalid", portion: "", kcal: "-1" }], time: "" };
  const { errors, meal } = errorsFor(wrong);
  assert.equal(meal, null);
  assert.deepEqual([...errors.keys()].sort(), ["food0", "kcal0", "time"]);
  assert.match(errors.get("kcal0"), /negative/);
  assert.equal(unfinished({ ...draft, ...wrong }, "kcal0"), false);
  for (const [text, time] of [
    ["19:41", "19:41"],
    ["1941", "19:41"],
    ["7:05", "07:05"],
    ["24:00", ""],
    ["12:60", ""],
    ["1", ""],
  ])
    assert.equal(parseTime(text), time);
});

test("the week distinguishes zero from missing and marks the goal", () => {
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
  const html = render(WeekDays, { data, goal: null, current: end });
  assert.equal(html.match(/role="listitem"/g).length, 7);
  assert.match(html, /id="day-2026-12-27"/);
  assert.equal(html.match(/Not logged/g).length, 4);
  assert.match(html, />0 kcal<.*>&lt;1 kcal<.*>1 kcal</);
  assert.doesNotMatch(html, /under|over/);
  data.days[1].total_kcal = 2100;
  data.days[2].total_kcal = 2300;
  assert.match(render(WeekDays, { data, goal: 2100, current: end }), /At goal.*200 over.*2,099 under/);
  const chart = render(WeekChart, { data, goal: 2100, current: end });
  assert.match(chart, /aria-valuetext="Sat, Jan 2: Not logged"/);
  assert.match(chart, /Goal 2,100/);
  assert.equal(chart.match(/class="teddy-bar"/g).length, 3);
  const week = render(WeekSummary, { data, goal: null });
  assert.match(week, /Average per logged day.*Total.*3 entries.*Days logged.*3\/7/);
  assert.match(render(WeekSummary, { data, goal: 2100 }), /Within goal.*2\/3/);
  assert.match(render(DateTitle, { day: end, current: end, week: true }), /Dec 27, 2026 – Jan 2, 2027/);
  assert.match(render(DateNav, { day: end, current: end, week: true }), /Previous week.*Choose end date.*Next week/);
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
    cursor_id: singleEntry.id,
    cursor_time: singleEntry.occurred_at,
  });
  assert.deepEqual(requests[0], requests[1]);
  assert.deepEqual(
    joined.meals.map((m) => m.id),
    ["a", "s", "b"],
  );
  assert.equal(joined.total_kcal, period.total_kcal);
  assert.equal(joined.has_more, false);
  assert.equal(await readPage(db, day, false, period), "changed");
  assert.equal(await readPage(db, day, false, period), "changed");
  await readPage(db, day, true);
  assert.deepEqual(requests.at(-1), { ending: day, week: true, cursor_time: null, cursor_id: null });
});

test("draft review keeps exact instants and supplied decimals, defaults optional portion, and handles DST", () => {
  const draft = makeDraft(entry, day, zone);
  draft.items[0].portion = "2 slices";
  const revised = prepare(draft, occurrences(draft, entry, zone));
  assert.equal(revised.occurred_at, entry.occurred_at);
  assert.deepEqual(revised.items[0], { food: "Toast", portion: "2 slices", kcal: 90.125 });
  const review = render(Review, { meal: revised, zone });
  assert.match(review, /01:30:42.123456 America\/Toronto \(UTC-05:00\)/);
  assert.match(review, /90.125 kcal.*10.375 kcal.*About 101 kilocalories/);

  const fresh = makeDraft(null, day, zone);
  fresh.time = "12:00";
  fresh.items[0] = { food: "Apple", portion: "", kcal: "95" };
  const preparedFresh = prepare(fresh, occurrences(fresh, null, zone));
  assert.equal(preparedFresh.label, "Apple");
  assert.deepEqual(preparedFresh.items, [{ food: "Apple", portion: "1 serving", kcal: 95 }]);

  const fold = occurrences(draft, null, zone);
  assert.equal(prepare(draft, fold).field, "offset");
  assert.equal(prepare({ ...draft, choice: fold[1] }, fold).occurred_at, day + "T01:30:00-05:00");
  const gap = { ...draft, day: "2026-03-08", time: "02:30" };
  assert.equal(prepare(gap, occurrences(gap, entry, zone)).field, "time");
});

test("the inline food form validates Unicode length and decimal input at the first offending field", () => {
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

  const addHtml = render(FoodForm, { entry: null, zone, date: day, online: true });
  assert.match(addHtml, /id="food0"/);
  assert.match(addHtml, /aria-label="Portion"/);
  assert.match(addHtml, /aria-label="Calories \(kcal\)"/);
  assert.match(addHtml, /type="submit"[^>]*disabled=""[^>]*>Save entry</);
  assert.doesNotMatch(addHtml, /Entry name/);

  const groupedHtml = render(FoodForm, { entry, zone, date: day, online: true });
  assert.match(groupedHtml, /aria-label="Calories \(kcal\) for food 2"/);
  assert.match(groupedHtml, /aria-label="Remove food 1"/);
  assert.match(groupedHtml, /type="submit"[^>]*>Save entry</);
});

test("logging a food again copies it into a new draft without its time or ID", () => {
  const draft = repeatDraft(entry, "2026-11-05", zone);
  assert.equal(draft.day, "2026-11-05");
  draft.time = "12:00";
  const meal = prepare(draft, occurrences(draft, null, zone));
  assert.deepEqual(meal.items, entry.items);
  assert.equal(meal.label, entry.label);
  assert.equal(meal.occurred_at, "2026-11-05T12:00:00-05:00");
  const html = render(FoodForm, { entry: null, repeat: singleEntry, zone, date: day, online: true });
  assert.match(html, /value="Banana"/);
  assert.match(html, /type="submit"(?![^>]*disabled)[^>]*>Save entry</);
});

test("recent foods keep the latest version of each name", () => {
  const older = { ...singleEntry, id: "old", items: [{ food: "banana", portion: "1 large", kcal: 130 }] };
  const list = [singleEntry, entry, older];
  assert.deepEqual(recentEntries(list).map((e) => e.id), ["s", "a"]);
  assert.deepEqual(recentFoods(list).map((f) => [f.food, f.kcal]), [["Banana", 105], ["Toast", 90.125], ["Jam", 10.375]]);
  assert.match(render(Recent, { entries: [singleEntry], disabled: false }), /Log Banana again, 105 kcal/);
  assert.equal(render(Recent, { entries: [], disabled: false }), "");
});

test("the CSV lists one row per food, oldest first, and never runs entry text as a formula", () => {
  const risky = {
    ...singleEntry,
    label: "=1+1",
    notes: "two\nlines",
    items: [{ food: 'Soup, "hot"', portion: "@cup", kcal: 12.5 }],
  };
  assert.equal(
    toCsv({ meals: [risky, entry], timezone: zone }),
    [
      "Date,Time,Time zone,Entry,Food,Portion,kcal,Notes",
      `2026-11-01,01:30,${zone},Toast & jam,Toast,1 slice,90.125,Test <b>note</b>`,
      `2026-11-01,01:30,${zone},Toast & jam,Jam,1 tsp,10.375,Test <b>note</b>`,
      `2026-11-01,09:15,${zone},'=1+1,"Soup, ""hot""",'@cup,12.5,"two\nlines"`,
      "",
    ].join("\r\n"),
  );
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
  const Consent = (props) => [
    createElement(ConsentDetails, { ...props, key: 1 }),
    createElement(ConsentActions, { ...props, key: 2 }),
  ];
  const expiry = Date.parse(pending.expires_at);
  const props = { pending, zone, now: expiry - 1, online: true, busy: "" };
  const consent = render(Consent, props);
  assert.match(
    consent,
    /&lt;b&gt;Client&lt;\/b&gt;.*Unverified.*https:\/\/agent.example\/callback\?x=1&amp;y=2/,
  );
  assert.match(consent, /Nov 1, 2026 · 01:30 America\/Toronto \(UTC-05:00\)/);
  assert.deepEqual(
    [...consent.matchAll(/<li>([^<]+)<\/li>/g)].map((m) => m[1]),
    [
      "Read your meal history and daily goal, if set",
      "Create meals you confirm in the agent",
      "Check whether a meal was saved",
    ],
  );
  assert.match(consent, /disabled=""[^>]*>Cancel request.*disabled=""[^>]*>Allow for 24 hours/);
  assert.match(render(Consent, { ...props, busy: "cancel" }), /Canceling….*Allow for 24 hours/);
  assert.match(render(Consent, { ...props, busy: "approve" }), /Cancel request.*Connecting…/);
  assert.doesNotMatch(consent, /type="submit"|Request expired|Reconnect to respond/);
  assert.match(render(Consent, { ...props, now: expiry }), /Request expired/);
  assert.match(render(Consent, { ...props, online: false }), /Reconnect to respond/);
  const ongoing = { ...props, pending: { ...pending, ongoing: true } };
  assert.match(render(Consent, ongoing), /Allow until revoked/);
  assert.match(render(Consent, ongoing), /Request expires.*Access lasts<\/dt><dd>Until you revoke it. Access renews automatically/);
  assert.doesNotMatch(render(Consent, ongoing), /For the next 24 hours|Allow for 24 hours/);
  assert.match(render(Consent, { ...ongoing, busy: "approve_ongoing" }), /Connecting…/);
});
