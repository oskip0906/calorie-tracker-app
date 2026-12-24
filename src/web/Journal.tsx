import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { Entry, Period } from "../shared/meal.js";
import type { Goal } from "../shared/goal.js";
import { DaySummary, GoalEditor } from "./DailyGoal.js";
import type { Theme } from "./appearance.js";
import { authorizationTicket } from "./Access.js";
import { Agents, Settings } from "./Connections.js";
import { FoodDelete, FoodForm, type DraftGuard } from "./FoodForm.js";
import { Icon } from "./Icon.js";
import { AddButton, DailyEstimates, DateToolbar, MealList, WeekSummary } from "./Meals.js";
import { focus, Notice, pretty, stamp, type Client } from "./ui.js";
import { mealCount, nextDayCheck, readPage, today } from "./history.js";
import { pollInterval } from "./journalReads.js";

const views = { journal: "Journal", history: "History", agents: "Agents", settings: "Settings" };
type View = keyof typeof views;
type Route = { view: View; day: string; ticket: string };
type Position = { expanded: string[]; pages: number; scroll: number; target: string };
type Outcome = { text: string; moved?: string; warning?: boolean };
type InlineAction =
  | { mode: "add"; zone: string; from: string }
  | { mode: "edit"; entry: Entry; zone: string }
  | { mode: "delete"; entry: Entry; zone: string }
  | null;
type LoadOptions = {
  mode?: "visit" | "refresh" | "focus" | "poll" | "mutation";
  previous?: Period | undefined;
  count?: number;
  after?: string;
};

function initial(zone: string): Route {
  const ticket = authorizationTicket();
  const hash = location.hash.slice(1).toLowerCase();
  const view = ticket ? "agents" : Object.hasOwn(views, hash) ? (hash as View) : "journal";
  return { view, day: history.state?.day ?? today(zone), ticket };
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
  const [route, setRoute] = useState(() => initial(zone));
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
  const [inlineAction, setInlineAction] = useState<InlineAction>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const request = useRef(0);
  const goalRequest = useRef(0);
  const lastRead = useRef(0);
  const restore = useRef<Position | undefined>(undefined);
  // Keep entry IDs and scroll targets in this session's component, out of URLs and browser storage.
  const positions = useRef(new Map<number, Position>());
  const pages = useRef(0);
  const version = useRef({ id: "", zone: "" });
  const guard = useRef<DraftGuard | undefined>(undefined);
  const position = useRef<number>(history.state?.position ?? 0);
  const returning = useRef(false);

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
        // A slow optional goal must not delay foods or the next cursor.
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
              text: "Entries or the time zone changed. Reloading from the first page.",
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
        pages.current = pageCount;
        version.current = { id: rows.version, zone: rows.timezone };
        setFailure(null);
        setData(rows);
        setZone(rows.timezone);
        setChecked(new Date(at).toISOString());
        setExpanded((open) => {
          if (saved) return saved.expanded;
          return open.filter((id) => meals.some((m) => m.id === id));
        });
        if (previous) {
          const first = meals[previous.meals.length];
          if (first) focus("meal-" + first.id);
          const n = meals.length - previous.meals.length;
          announce(`${n} more ${n === 1 ? "item" : "items"} loaded. Showing ${meals.length}.`);
        } else if (after) {
          focus(meals.some((m) => "meal-" + m.id === after) ? after : "add");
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
              previous ? "Couldn’t load more items." : "Refresh failed. These items may be out of date.",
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
      history.replaceState({ day, position: index }, "");
      history.pushState({ day: next.day, position: index + 1 }, "", "#" + next.view);
    }
    position.current = back ? index : index + 1;
    request.current++;
    goalRequest.current++;
    pages.current = 0;
    restore.current = back ? positions.current.get(index) : undefined;
    setInlineAction(null);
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
    if (next.view !== view) {
      window.scrollTo(0, 0);
      focus("heading");
    }
  }
  function go(next: View, date = day) {
    if (next === view && date === day) {
      focus("heading");
      return;
    }
    leave(() => navigate({ view: next, day: date, ticket: "" }));
  }
  // Ask before a link, a date or the browser's Back button drops a draft.
  function leave(proceed: () => void) {
    const held = guard.current?.(() => {
      guard.current = undefined;
      setInlineAction(null);
      proceed();
    });
    if (!held) proceed();
    return held;
  }
  useEffect(() => {
    const pop = () => {
      if (returning.current) {
        returning.current = false;
        return;
      }
      const steps = (history.state?.position ?? 0) - position.current;
      if (steps && guard.current) {
        // The address already changed. Restore it until the draft is settled.
        const held = guard.current(() => {
          guard.current = undefined;
          setInlineAction(null);
          history.go(steps);
        });
        if (held) {
          returning.current = true;
          history.go(-steps);
          return;
        }
      }
      navigate(initial(zone), true);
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
    if (inlineAction || editingGoal) return;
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
  }, [route, zone, inlineAction, editingGoal, online, db]);

  useEffect(() => {
    if (!reading) {
      window.addEventListener("focus", db.journal.clear);
      document.addEventListener("visibilitychange", db.journal.clear);
      return () => {
        window.removeEventListener("focus", db.journal.clear);
        document.removeEventListener("visibilitychange", db.journal.clear);
      };
    }
    if (!online || inlineAction || editingGoal || busy || failure) return;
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
  }, [online, reading, inlineAction, editingGoal, busy, failure, load, db]);

  function startAdd(from: string) {
    request.current++;
    setInlineAction({ mode: "add", zone, from });
  }
  function startEdit(entry: Entry) {
    request.current++;
    setInlineAction({ mode: "edit", entry, zone });
  }
  function startDelete(entry: Entry) {
    request.current++;
    setInlineAction({ mode: "delete", entry, zone });
  }
  function cancelInline() {
    const target = !inlineAction ? "add" : inlineAction.mode === "add" ? inlineAction.from : "meal-" + inlineAction.entry.id;
    setInlineAction(null);
    focus(target);
  }
  function finishInline(text: string, saved?: Entry, inspectDay?: string) {
    const prevId = inlineAction && inlineAction.mode !== "add" ? inlineAction.entry.id : undefined;
    const index = prevId ? (data?.meals.findIndex((meal) => meal.id === prevId) ?? -1) : -1;
    const neighbor = index >= 0 ? (data?.meals[index + 1] ?? data?.meals[index - 1]) : undefined;
    const target = saved ?? neighbor;
    setInlineAction(null);
    if (inspectDay && inspectDay !== day) {
      go("journal", inspectDay);
    } else {
      void load({
        count: pages.current || 1,
        after: target ? "meal-" + target.id : "add",
        mode: "mutation",
      });
    }
    setOutcome({
      text,
      moved: saved && saved.day !== day ? saved.day : "",
      warning: !!inspectDay,
    });
  }

  useEffect(() => {
    if (!outcome || outcome.moved || outcome.warning) return;
    const timer = window.setTimeout(() => setOutcome(undefined), 5000);
    return () => window.clearTimeout(timer);
  }, [outcome]);

  const open = (date: string) => go("journal", date);
  const refresh = () => void load({ count: pages.current || 1 });
  const disabled = !!failure || !online || busy;
  const offline = !online && <Notice kind="warn">You’re offline. Reconnect to make changes.</Notice>;
  const todayDate = today(zone);

  return (
    <>
      {createPortal(
        <nav aria-label="Main">
          {(Object.keys(views) as View[]).map((v) => (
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
      {view === "agents" ? (
        <Agents key={ticket} db={db} zone={zone} online={online} ticket={ticket} />
      ) : view === "settings" ? (
        <Settings
          db={db}
          zone={zone}
          online={online}
          changeZone={setZone}
          theme={theme}
          setTheme={setTheme}
        />
      ) : (
        <>
          <DateToolbar
            key={view}
            day={day}
            current={todayDate}
            week={week}
            select={(date) => {
              if (date === day) refresh();
              else go(view, date);
            }}
            refresh={refresh}
            disabled={busy || !online}
          >
            {!week && <AddButton id="add-top" disabled={disabled || !data || !!inlineAction} onAdd={startAdd} />}
          </DateToolbar>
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
              {!online ? "You’re offline. Changes are paused." : busy ? "Loading entries…" : announcement}
            </span>
          </div>
          {(failure || !online) && (
            <Notice kind={data || !online ? "warn" : "bad"}>
              <p>
                {!online
                  ? "You’re offline. Reconnect to refresh."
                  : failure === "more"
                    ? "Couldn’t load more items."
                    : data
                      ? "Refresh failed. These items may be out of date."
                      : "We couldn’t load these entries. Check your connection and try again."}
                {checked && <> Last checked {stamp(checked, zone)}.</>}
              </p>
              {online && (
                <button
                  disabled={busy}
                  onClick={failure === "more" ? () => void load({ previous: data }) : refresh}
                >
                  {failure === "more" ? "Retry page" : data ? "Retry refresh" : "Retry"}
                </button>
              )}
            </Notice>
          )}
          <div aria-busy={busy}>
            {busy && !data && (
              <div aria-hidden="true">
                <div className="skeleton summary-skeleton" />
                {[1, 2, 3, 4].map((row) => (
                  <div className="skeleton row-skeleton" key={row} />
                ))}
              </div>
            )}
            {data && (
              <>
                {week ? (
                  <WeekSummary data={data} />
                ) : (
                  <DaySummary
                    total={data.total_kcal}
                    count={mealCount(data)}
                    goal={goal}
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
                {week ? (
                  <DailyEstimates data={data} current={todayDate} open={open} />
                ) : (
                  <MealList
                    data={data}
                    disabled={disabled}
                    expanded={expanded}
                    toggle={(id, show) =>
                      setExpanded((list) => (show ? [...list, id] : list.filter((x) => x !== id)))
                    }
                    editingId={inlineAction?.mode === "edit" ? inlineAction.entry.id : null}
                    deletingId={inlineAction?.mode === "delete" ? inlineAction.entry.id : null}
                    adding={inlineAction?.mode === "add"}
                    onStartAdd={startAdd}
                    onEdit={startEdit}
                    onDelete={startDelete}
                    renderAdd={() => (
                      <FoodForm
                        db={db}
                        zone={inlineAction?.zone ?? zone}
                        date={day}
                        online={online}
                        entry={null}
                        cancel={cancelInline}
                        finish={finishInline}
                        guard={guard}
                      />
                    )}
                    renderEdit={(entry) => (
                      <FoodForm
                        db={db}
                        zone={inlineAction?.zone ?? zone}
                        date={day}
                        online={online}
                        entry={entry}
                        cancel={cancelInline}
                        finish={finishInline}
                        guard={guard}
                      />
                    )}
                    renderDelete={(entry) => (
                      <FoodDelete
                        db={db}
                        zone={inlineAction?.zone ?? zone}
                        online={online}
                        entry={entry}
                        cancel={cancelInline}
                        finish={finishInline}
                      />
                    )}
                    more={() => void load({ previous: data })}
                  />
                )}
              </>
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
        </>
      )}
    </>
  );
}
