import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Entry, Period } from "../shared/meal.js";
import type { Goal } from "../shared/goal.js";
import { DailyGoal, GoalEditor } from "./DailyGoal.js";
import type { Theme } from "./appearance.js";
import { authorizationTicket } from "./Access.js";
import { Agents, Settings } from "./Connections.js";
import { Icon } from "./Icon.js";
import { DateControls, DailyEstimates, MealList, Summary } from "./Meals.js";
import { focus, Heading, Notice, pretty, stamp, type Client } from "./ui.js";
import { nextDayCheck, readPage, today } from "./history.js";
import { pollInterval } from "./journalReads.js";

const Editor = lazy(() => import("./Editor.js").then(({ Editor }) => ({ default: Editor })));
const Friends = lazy(() => import("./Friends.js"));
const views = {
  journal: "Journal",
  history: "History",
  friends: "Friends",
  agents: "Agents",
  settings: "Settings",
};
type View = keyof typeof views;
type Route = { view: View; day: string; ticket: string; friend?: string | undefined };
type Position = { expanded: string[]; pages: number; scroll: number; target: string };
type Outcome = { text: string; moved?: string; warning?: boolean };
type LoadOptions = {
  mode?: "visit" | "refresh" | "focus" | "poll" | "mutation";
  previous?: Period | undefined;
  count?: number;
  after?: string;
};

function initial(zone: string, db: Client): Route {
  const ticket = authorizationTicket();
  const hash = location.hash.slice(1).toLowerCase();
  const view = ticket ? "agents" : Object.hasOwn(views, hash) ? (hash as View) : "journal";
  return {
    view: view === "friends" && !db.friendsMode ? "journal" : view,
    day: history.state?.day ?? today(zone),
    ticket,
    friend: view === "friends" ? history.state?.friend : undefined,
  };
}

type JournalProps = {
  db: Client;
  initialZone: string;
  online: boolean;
  navigation: HTMLElement;
  theme: Theme;
  setTheme: (theme: Theme) => void;
};

export function Journal({ db, initialZone, online, navigation, theme, setTheme }: JournalProps) {
  const [zone, setZone] = useState(initialZone);
  const [route, setRoute] = useState(() => initial(zone, db));
  const { day, view, ticket } = route;
  const week = view === "history";
  const reading = week || view === "journal";
  const [data, setData] = useState<Period>();
  const [goal, setGoal] = useState<Goal | null>();
  const [editingGoal, setEditingGoal] = useState<Goal>();
  const [initialDay] = useState(() => today(initialZone));
  const currentDay = useRef(initialDay);
  const [checked, setChecked] = useState("");
  const [busy, setBusy] = useState(true);
  const [failure, setFailure] = useState<"read" | "more" | null>(null);
  const [outcome, setOutcome] = useState<Outcome>();
  const [announcement, announce] = useState("");
  const [editor, setEditor] = useState<{ entry: Entry | null; remove: boolean; zone: string } | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const request = useRef(0);
  const goalRequest = useRef(0);
  const lastRead = useRef(0);
  const restore = useRef<Position | undefined>(undefined);
  // Keep meal IDs and scroll targets in this session's component, out of URLs and browser storage.
  const positions = useRef(new Map<number, Position>());
  const pages = useRef(0);
  const version = useRef({ id: "", zone: "" });

  const load = useCallback(
    async ({ previous, count = 1, after, mode = "refresh" }: LoadOptions = {}) => {
      if (!reading || !navigator.onLine) return;
      const seq = ++request.current;
      const quiet = mode === "poll" || mode === "focus";
      if (!previous && (mode === "focus" || mode === "refresh")) db.journal.clear();
      const cached = mode === "visit" ? db.journal.page(day, week) : undefined;
      if (!quiet) {
        setBusy(true);
        setFailure(null);
        announce("");
      }
      let rows = previous;
      let pageCount = previous ? pages.current : 0;
      try {
        // A slow optional goal must not delay meals or the next cursor.
        if (!week && !previous) {
          const id = ++goalRequest.current;
          void db.journal.goal().then((result) => {
            if (id === goalRequest.current) setGoal(result);
          });
        }
        const at = cached?.at ?? Date.now();
        for (let i = 0; i < count; i++) {
          const page = i === 0 && cached ? cached.data : await readPage(db, day, week, rows);
          if (seq !== request.current) return;
          if (page === "changed") {
            setOutcome({
              text: "Meals or the time zone changed. Reloading from the first page.",
              warning: true,
            });
            void load();
            return;
          }
          if (!rows) {
            lastRead.current = at;
            if (!cached) db.journal.remember(day, week, page, at);
            if (quiet && page.version === version.current.id && page.timezone === version.current.zone)
              return;
          }
          rows = page;
          pageCount++;
          if (!rows.has_more) break;
        }
        if (!rows) return;
        const meals = rows.meals;
        const saved = restore.current;
        restore.current = undefined;
        const initialRead = pages.current === 0;
        pages.current = pageCount;
        version.current = { id: rows.version, zone: rows.timezone };
        setFailure(null);
        setData(rows);
        setZone(rows.timezone);
        setChecked(new Date(at).toISOString());
        setExpanded((open) => {
          if (saved) return saved.expanded;
          if (after && meals.some((m) => "meal-" + m.id === after)) {
            return [...new Set([...open, after.slice(5)])];
          }
          if (initialRead && !week && meals[0]) return [meals[0].id];
          return open.filter((id) => meals.some((m) => m.id === id));
        });
        if (previous) {
          const first = meals[previous.meals.length];
          if (first) focus("meal-" + first.id);
          const n = meals.length - previous.meals.length;
          announce(`${n} more ${n === 1 ? "meal" : "meals"} loaded. Showing ${meals.length}.`);
        } else if (after) {
          focus(meals.some((m) => "meal-" + m.id === after) ? after : "meals");
        } else if (saved) {
          requestAnimationFrame(() => {
            if (seq !== request.current) return;
            window.scrollTo(0, saved.scroll);
            document.getElementById(saved.target)?.focus({ preventScroll: true });
          });
        } else if (!quiet) {
          announce(week ? "History up to date." : "Journal up to date.");
        }
      } catch {
        if (seq === request.current && !quiet) {
          setFailure(previous ? "more" : "read");
          if (pages.current)
            announce(
              previous ? "Couldn’t load more meals." : "Refresh failed. These meals may be out of date.",
            );
        }
      } finally {
        if (seq === request.current && !quiet) setBusy(false);
      }
    },
    [day, reading, week, db],
  );

  function navigate(next: Route, back = false) {
    const index = history.state?.position ?? 0;
    if (!back) {
      positions.current.set(index, {
        expanded,
        pages: pages.current,
        scroll: window.scrollY,
        target: document.activeElement?.id ?? "",
      });
      history.replaceState({ ...history.state, day, position: index }, "");
      history.pushState({ day: next.day, position: index + 1 }, "", "#" + next.view);
    }
    request.current++;
    goalRequest.current++;
    pages.current = 0;
    restore.current = back ? positions.current.get(index) : undefined;
    setExpanded([]);
    setEditingGoal(undefined);
    setGoal(undefined);
    setData(undefined);
    setChecked("");
    setFailure(null);
    setBusy(true);
    setRoute(next);
    setOutcome(undefined);
    announce("");
    window.scrollTo(0, 0);
    focus("heading");
  }
  function go(next: View, date = day) {
    if (next === view && date === day) {
      if (next === "friends" && route.friend) history.back();
      else focus("heading");
      return;
    }
    navigate({ view: next, day: date, ticket: "" });
  }
  useEffect(() => {
    const pop = () => {
      if (!editor) navigate(initial(zone, db), true);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  });

  // A cache hit can restore the view before the loading skeleton paints.
  useLayoutEffect(() => {
    if (!online) db.journal.clear();
    if (online && reading) void load({ count: restore.current?.pages || pages.current || 1, mode: "visit" });
    else setBusy(false);
    return () => {
      request.current++;
      goalRequest.current++;
    };
  }, [route, online, load, db]);

  useEffect(() => {
    if (editor || editingGoal) return;
    let timer: number;
    function checkDate() {
      window.clearTimeout(timer);
      const current = today(zone);
      const previous = currentDay.current;
      currentDay.current = current;
      if (current !== previous) db.journal.clear();
      if (current !== previous && day === previous && !week) {
        // Follow Today without pushing another navigation entry or changing
        // a deliberately selected historical date.
        request.current++;
        pages.current = 0;
        setData(undefined);
        setChecked("");
        setFailure(null);
        setOutcome(undefined);
        setBusy(online);
        history.replaceState({ ...history.state, day: current }, "");
        setRoute({ ...route, day: current });
      }
      timer = window.setTimeout(checkDate, nextDayCheck(zone));
    }
    checkDate();
    window.addEventListener("focus", checkDate);
    document.addEventListener("visibilitychange", checkDate);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("focus", checkDate);
      document.removeEventListener("visibilitychange", checkDate);
    };
  }, [route, zone, editor, editingGoal, online, db]);

  useEffect(() => {
    if (!reading) {
      window.addEventListener("focus", db.journal.clear);
      document.addEventListener("visibilitychange", db.journal.clear);
      return () => {
        window.removeEventListener("focus", db.journal.clear);
        document.removeEventListener("visibilitychange", db.journal.clear);
      };
    }
    if (!online || editor || editingGoal || busy || failure) return;
    let refreshing: "focus" | "poll" | undefined;
    function refreshQuietly(mode: "focus" | "poll") {
      if (document.hidden || !navigator.onLine) return;
      // Focus also checks the goal, even if a meal-only poll is outstanding.
      if (refreshing && (mode === "poll" || refreshing === "focus")) return;
      refreshing = mode;
      if (mode === "focus") {
        clearTimeout(timer);
        timer = window.setTimeout(poll, pollInterval);
      }
      void load({ count: pages.current || 1, mode }).finally(() => {
        if (refreshing === mode) refreshing = undefined;
      });
    }
    const foreground = () => refreshQuietly("focus");
    const poll = () => {
      timer = window.setTimeout(poll, pollInterval);
      refreshQuietly("poll");
    };
    // Reopening a cached day must not buy it another full polling interval.
    const age = Math.max(0, Date.now() - lastRead.current);
    let timer = window.setTimeout(poll, Math.max(0, pollInterval - age));
    window.addEventListener("focus", foreground);
    document.addEventListener("visibilitychange", foreground);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("focus", foreground);
      document.removeEventListener("visibilitychange", foreground);
    };
  }, [online, reading, editor, editingGoal, busy, failure, load, db]);

  function edit(entry: Entry | null, remove = false) {
    request.current++;
    history.pushState({ ...history.state, day, editing: true }, "");
    // Reconnecting can reload a changed account zone. Keep this draft's wall time in its original zone.
    setEditor({ entry, remove, zone });
  }
  function dismiss(after?: () => void) {
    setEditor(null);
    if (!history.state?.editing) return after?.();
    // The temporary history entry lets Back follow the editor’s safe cancel path.
    window.addEventListener(
      "popstate",
      (event) => {
        event.stopImmediatePropagation();
        after?.();
      },
      { capture: true, once: true },
    );
    history.back();
  }
  function finish(text: string, saved?: Entry, inspectDay?: string) {
    const id = editor?.entry?.id;
    const index = data?.meals.findIndex((meal) => meal.id === id) ?? -1;
    const neighbor = data?.meals[index + 1] ?? data?.meals[index - 1];
    const target = saved ?? neighbor;
    dismiss(() => {
      if (inspectDay && inspectDay !== day) go("journal", inspectDay);
      else
        void load({
          count: pages.current || 1,
          after: target ? "meal-" + target.id : "meals",
          mode: "mutation",
        });
      setOutcome({
        text,
        moved: saved && saved.day !== day ? saved.day : "",
        warning: !!inspectDay,
      });
    });
  }

  const open = (date: string) => go("journal", date);
  const refresh = () => void load({ count: pages.current || 1 });
  const disabled = !!failure || !online || busy;
  const offline = !online && <Notice kind="warn">You’re offline. Reconnect to make changes.</Notice>;
  return (
    <>
      {createPortal(
        <nav aria-label="Main" className={db.friendsMode ? "with-friends" : undefined}>
          {(Object.keys(views) as View[])
            .filter((v) => v !== "friends" || db.friendsMode)
            .map((v) => (
              <a
                key={v}
                id={"nav-" + v}
                href={"#" + v}
                aria-current={view === v ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(v);
                }}
              >
                <Icon name={v} />
                {views[v]}
              </a>
            ))}
        </nav>,
        navigation,
      )}
      {!reading && offline}
      {view === "friends" ? (
        <Suspense fallback={<p role="status">Loading friends…</p>}>
          <Friends
            db={db}
            online={online}
            selected={route.friend}
            select={(friend) => {
              const state = {
                day,
                position: (history.state?.position ?? 0) + (route.friend ? 0 : 1),
                friend,
              };
              if (route.friend) history.replaceState(state, "", "#friends");
              else history.pushState(state, "", "#friends");
              setRoute({ ...route, friend });
              window.scrollTo(0, 0);
              focus("friend-detail");
            }}
          />
        </Suspense>
      ) : view === "agents" ? (
        <Agents key={ticket} db={db} zone={zone} online={online} ticket={ticket} />
      ) : view === "settings" ? (
        <Settings
          db={db}
          zone={zone}
          online={online}
          changeZone={setZone}
          theme={theme}
          setTheme={setTheme}
          agents={() => go("agents")}
        />
      ) : (
        <>
          <Heading
            right={
              <DateControls
                key={view + day}
                day={day}
                week={week}
                select={(date) => {
                  if (date === day) refresh();
                  else go(view, date);
                }}
                refresh={refresh}
                disabled={busy || !online}
              />
            }
          >
            {week ? "History" : "Meal journal"}
          </Heading>
          <div role="status" className={outcome ? "feedback" : "sr"}>
            {outcome && (
              <Notice kind={outcome.warning ? "warn" : "ok"}>
                <p>{outcome.text}</p>
                {outcome.moved && (
                  <button onClick={() => open(outcome.moved!)}>View {pretty(outcome.moved)}</button>
                )}
                <button
                  onClick={() => {
                    setOutcome(undefined);
                    focus("heading");
                  }}
                >
                  Dismiss
                </button>
              </Notice>
            )}
            <span className="sr">
              {!online ? "You’re offline. Changes are paused." : busy ? "Loading meals…" : announcement}
            </span>
          </div>
          {(failure || !online) && (
            <Notice kind={data || !online ? "warn" : "bad"}>
              <p>
                {!online
                  ? "You’re offline. Reconnect to refresh."
                  : failure === "more"
                    ? "Couldn’t load more meals."
                    : data
                      ? "Refresh failed. These meals may be out of date."
                      : "We couldn’t load these meals. Check your connection and try again."}
                {checked && <> Last checked {stamp(checked, zone)}.</>}
              </p>
              <button
                disabled={!online || busy}
                onClick={failure === "more" ? () => void load({ previous: data }) : refresh}
              >
                {failure === "more" ? "Retry page" : data ? "Retry refresh" : "Retry"}
              </button>
            </Notice>
          )}
          <div aria-busy={busy}>
            {busy && !data && (
              <div aria-hidden="true">
                <p>Loading meals…</p>
                <div className="layout">
                  <div className="skeleton tall" />
                  <div className="stack">
                    <div className="skeleton" />
                    <div className="skeleton" />
                    <div className="skeleton" />
                  </div>
                </div>
              </div>
            )}
            {data && (
              <div className="layout">
                <Summary data={data} day={day} week={week} open={open} history={() => go("history")}>
                  {!week && (
                    <DailyGoal
                      goal={goal}
                      total={data.total_kcal}
                      disabled={disabled}
                      edit={(snapshot) => {
                        // Discard a quiet refresh that started before this edit.
                        request.current++;
                        goalRequest.current++;
                        setEditingGoal(snapshot);
                      }}
                      retry={refresh}
                    />
                  )}
                </Summary>
                {week ? (
                  <DailyEstimates data={data} open={open} />
                ) : (
                  <MealList
                    data={data}
                    disabled={disabled}
                    expanded={expanded}
                    toggle={(id, show) =>
                      setExpanded((list) => (show ? [...list, id] : list.filter((x) => x !== id)))
                    }
                    edit={edit}
                    more={() => void load({ previous: data })}
                    agents={() => go("agents")}
                  />
                )}
              </div>
            )}
          </div>
          {editingGoal && (
            <GoalEditor
              db={db}
              goal={editingGoal}
              online={online}
              close={(saved, reload) => {
                setEditingGoal(undefined);
                goalRequest.current++;
                if (saved) {
                  db.journal.saved(saved);
                  setGoal(saved);
                  setOutcome({ text: saved.kcal ? "Daily goal saved." : "Daily goal cleared." });
                }
                if (reload) refresh();
                focus("daily-goal");
              }}
            />
          )}
          {editor && (
            <Suspense fallback={<p role="status">Opening meal…</p>}>
              <Editor
                {...editor}
                db={db}
                date={day}
                online={!disabled}
                finish={finish}
                cancel={() => dismiss()}
              />
            </Suspense>
          )}
        </>
      )}
    </>
  );
}
