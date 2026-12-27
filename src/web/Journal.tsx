import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/teddyui/button";
import { Icon } from "@/components/teddyui/icon";
import { Kbd } from "@/components/teddyui/kbd";
import { Skeleton } from "@/components/teddyui/skeleton";
import { toast } from "@/components/teddyui/toast";
import type { Goal } from "../shared/goal.js";
import type { Entry, Period } from "../shared/meal.js";
import Friends from "./Friends.js";
import { Agents } from "./Agents.js";
import { authorizationTicket } from "./authorization.js";
import { canStep, DateNav, dateNote, DateTitle } from "./DateNav.js";
import { DayLog, Recent } from "./DayLog.js";
import { DeleteFood } from "./DeleteFood.js";
import { FoodForm, type DraftGuard, type Outcome } from "./FoodForm.js";
import { readRecent, recentEntries, recentFoods } from "./foods.js";
import { pretty, stamp } from "./format.js";
import { DaySummary, GoalEditor } from "./Goal.js";
import { ExportButton, WeekChart, WeekDays, WeekSummary } from "./WeekLog.js";
import { mealCount, nextDayCheck, readPage, shift, today } from "./history.js";
import { useMedia, usePhone, useShortcuts } from "./hooks.js";
import { pollInterval } from "./journalReads.js";
import { Settings } from "./Settings.js";
import { Shell, views, type Appearance, type View } from "./Shell.js";
import { focus, IconButton, Notice, PageHead, type Client } from "./ui.js";

type Route = { view: View; day: string; ticket: string; friend?: string };
type Position = { expanded: string[]; pages: number; scroll: number; target: string };
type Action =
  | { mode: "add"; zone: string; from: string; repeat?: Entry }
  | { mode: "edit" | "delete"; zone: string; entry: Entry };
type LoadOptions = {
  mode?: "visit" | "refresh" | "focus" | "poll" | "mutation";
  previous?: Period;
  count?: number;
  after?: string;
};

const recentLifetime = 5 * 60_000;

function initial(zone: string, db: Client): Route {
  const ticket = authorizationTicket();
  const hash = location.hash.slice(1).toLowerCase();
  const known = Object.hasOwn(views, hash) && (hash !== "friends" || db.friendsMode);
  const view = ticket ? "agents" : known ? (hash as View) : "journal";
  const friend = view === "friends" ? history.state?.friend : undefined;
  return { view, friend, day: history.state?.day ?? today(zone), ticket };
}

type Props = { db: Client; initialZone: string; online: boolean; appearance: Appearance };

export function Journal({ db, initialZone, online, appearance }: Props) {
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
  const [warning, setWarning] = useState("");
  const [announcement, announce] = useState("");
  const [action, setAction] = useState<Action | null>(null);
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
        if (!previous) {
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
            setWarning("Entries or the time zone changed. Reloading from the first page.");
            void load();
            return;
          }
          if (!rows) {
            lastRead.current = at;
            if (!cached) db.journal.remember(day, week, page, at);
            if (quiet && page.version === version.current.id && page.timezone === version.current.zone) return;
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
        setExpanded((open) => saved?.expanded ?? open.filter((id) => meals.some((m) => m.id === id)));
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
            announce(previous ? "Couldn’t load more items." : "Refresh failed. These items may be out of date.");
        }
      } finally {
        if (seq === request.current && !quiet) setBusy(false);
      }
    },
    [day, reading, week, db],
  );

  // Forget everything read for the previous day or page.
  function reset() {
    request.current++;
    pages.current = 0;
    setData(undefined);
    setChecked("");
    setFailure(null);
    setWarning("");
  }

  function navigate(next: Route, back = false) {
    const index = history.state?.position ?? 0;
    if (!back) {
      positions.current.set(index, {
        expanded,
        pages: pages.current,
        scroll: window.scrollY,
        target: document.activeElement?.id ?? "",
      });
      history.replaceState({ day, position: index, friend: route.friend }, "");
      history.pushState({ day: next.day, position: index + 1 }, "", "#" + next.view);
    }
    position.current = back ? index : index + 1;
    restore.current = back ? positions.current.get(index) : undefined;
    reset();
    goalRequest.current++;
    setAction(null);
    setExpanded([]);
    setEditingGoal(undefined);
    setGoal(undefined);
    setBusy(true);
    setRoute(next);
    announce("");
  }

  // Move to the new page's heading as it appears. A frame later could take
  // focus from a field the person has already chosen.
  const shownView = useRef(view);
  useLayoutEffect(() => {
    if (shownView.current === view) return;
    shownView.current = view;
    window.scrollTo(0, 0);
    document.getElementById("heading")?.focus({ preventScroll: true });
  }, [view]);

  // Ask before a link, a date or the browser's Back button drops a draft.
  function leave(proceed: () => void) {
    const held = guard.current?.(() => {
      guard.current = undefined;
      setAction(null);
      proceed();
    });
    if (!held) proceed();
  }
  function go(next: View, date = day) {
    if (next === view && route.friend) return history.back();
    if (next === view && date === day) return focus("heading");
    leave(() => navigate({ view: next, day: date, ticket: "" }));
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
          setAction(null);
          history.go(steps);
        });
        if (held) {
          returning.current = true;
          history.go(-steps);
          return;
        }
      }
      navigate(initial(zone, db), true);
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
    if (action || editingGoal) return;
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
        reset();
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
  }, [route, zone, action, editingGoal, online, db]);

  useEffect(() => {
    if (!reading) {
      window.addEventListener("focus", db.journal.clear);
      document.addEventListener("visibilitychange", db.journal.clear);
      return () => {
        window.removeEventListener("focus", db.journal.clear);
        document.removeEventListener("visibilitychange", db.journal.clear);
      };
    }
    if (!online || action || editingGoal || busy || failure) return;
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
  }, [online, reading, action, editingGoal, busy, failure, load, db]);

  const todayDate = today(zone);
  const phone = usePhone();
  const roomy = useMedia("(min-width: 1080px)");
  const recent = useRecent(db, online && view === "journal" && !!data && (roomy || !!action), todayDate, data?.meals);

  // Opening a form or dialog holds the list still, so drop any read in flight.
  function start(next: Action) {
    request.current++;
    setAction(next);
  }
  const add = (from = "add") => start({ mode: "add", zone, from });
  // Logging an earlier food again means now, so it lands on today.
  function repeat(entry: Entry, from: string) {
    if (day === todayDate) return start({ mode: "add", zone, from, repeat: entry });
    navigate({ view: "journal", day: todayDate, ticket: "" });
    setAction({ mode: "add", zone, from: "add", repeat: entry });
  }
  function cancel() {
    setAction(null);
    if (action) focus(action.mode === "add" ? action.from : "meal-" + action.entry.id);
  }
  function finish(outcome: Outcome) {
    const id = action && action.mode !== "add" ? action.entry.id : undefined;
    const index = data?.meals.findIndex((meal) => meal.id === id) ?? -1;
    const neighbor = index < 0 ? undefined : (data?.meals[index + 1] ?? data?.meals[index - 1]);
    const saved = outcome.kind === "saved" ? outcome.entry : undefined;
    const target = saved ?? neighbor;
    guard.current = undefined;
    setAction(null);
    if (outcome.kind === "check" && outcome.day !== day) go("journal", outcome.day);
    else
      void load({
        count: pages.current || 1,
        after: target ? "meal-" + target.id : "add",
        mode: "mutation",
      });
    if (outcome.kind === "check") return setWarning(outcome.text);
    const moved = saved && saved.day !== day ? saved.day : undefined;
    toast({
      title: outcome.text,
      variant: outcome.kind === "saved" ? "success" : "default",
      ...(moved && { action: { label: "View " + pretty(moved), onClick: () => openDay.current(moved) } }),
    });
  }

  const open = (date: string) => go("journal", date);
  // A toast can outlive the render that made it.
  const openDay = useRef(open);
  openDay.current = open;
  const refresh = () => void load({ count: pages.current || 1 });
  const select = (date: string) => (date === day ? refresh() : go(view, date));
  const disabled = !!failure || !online || busy;
  const canAdd = !disabled && !!data && !action;

  const step = (days: number) => () => {
    if (canStep(day, days)) select(shift(day, days));
  };
  useShortcuts(
    {
      "[": step(week ? -7 : -1),
      "]": step(week ? 7 : 1),
      t: () => day !== todayDate && select(todayDate),
      n: () => !week && canAdd && add(),
    },
    reading && !action && !editingGoal,
  );

  const shell = { appearance, view, go, friends: !!db.friendsMode };
  if (view === "friends")
    return (
      <Shell {...shell}>
        {!online && <Notice kind="warning">You’re offline. Reconnect to check sharing.</Notice>}
        <Friends
          db={db}
          online={online}
          selected={route.friend}
          select={(friend) => {
            const state = { day, friend, position: position.current + (route.friend ? 0 : 1) };
            if (route.friend) history.replaceState(state, "", "#friends");
            else history.pushState(state, "", "#friends");
            position.current = state.position;
            setRoute({ ...route, friend });
            window.scrollTo(0, 0);
            focus("friend-detail");
          }}
        />
      </Shell>
    );
  if (view === "agents")
    return (
      <Shell {...shell}>
        {!online && <Notice kind="warning">You’re offline. Reconnect to make changes.</Notice>}
        <Agents key={ticket} db={db} zone={zone} online={online} ticket={ticket} />
      </Shell>
    );
  if (view === "settings")
    return (
      <Shell {...shell}>
        {!online && <Notice kind="warning">You’re offline. Reconnect to make changes.</Notice>}
        <Settings db={db} zone={zone} online={online} changeZone={setZone} appearance={appearance} />
      </Shell>
    );

  const form = (entry: Entry | null, again?: Entry) => (
    <FoodForm
      key={entry?.id ?? again?.id ?? "new"}
      db={db}
      zone={action?.zone ?? zone}
      date={day}
      online={online}
      entry={entry}
      repeat={again}
      foods={recentFoods(recent)}
      cancel={cancel}
      finish={finish}
      guard={guard}
    />
  );

  return (
    <Shell {...shell}>
      <PageHead
        title={<DateTitle key={view} day={day} current={todayDate} week={week} />}
        sub={dateNote(day, todayDate, week)}
        nav={<DateNav day={day} current={todayDate} week={week} select={select} />}
        actions={
          <>
            <IconButton
              icon="refresh"
              label={week ? "Refresh history" : "Refresh journal"}
              disabled={busy || !online}
              onClick={refresh}
            />
            {week ? (
              <ExportButton db={db} day={day} disabled={disabled || !data || !mealCount(data)} />
            ) : (
              <Button id="add" disabled={!canAdd} onClick={() => add()}>
                <Icon name="plus" />
                Add food
                {!phone && <Kbd>N</Kbd>}
              </Button>
            )}
          </>
        }
      />
      <span className="teddy-sr-only" role="status">
        {!online ? "You’re offline. Changes are paused." : busy ? "Loading entries…" : announcement}
      </span>
      {warning && (
        <Notice
          kind="warning"
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setWarning("");
                focus("heading");
              }}
            >
              Dismiss
            </Button>
          }
        >
          {warning}
        </Notice>
      )}
      {(failure || !online) && (
        <Notice
          kind={data || !online ? "warning" : "destructive"}
          action={
            online && (
              <Button
                size="sm"
                variant="outline"
                disabled={busy}
                onClick={failure === "more" ? () => void load({ previous: data }) : refresh}
              >
                Retry
              </Button>
            )
          }
        >
          {!online
            ? "You’re offline. Reconnect to refresh."
            : failure === "more"
              ? "Couldn’t load more items."
              : data
                ? "Refresh failed. These items may be out of date."
                : "We couldn’t load these entries. Check your connection and try again."}
          {checked && ` Last checked ${stamp(checked, zone)}.`}
        </Notice>
      )}
      <div aria-busy={busy}>
        {busy && !data && <Loading week={week} />}
        {data && week && (
          <>
            <WeekSummary data={data} goal={goal?.kcal ?? null} />
            <div className="split split-week">
              <WeekChart data={data} goal={goal?.kcal ?? null} current={todayDate} open={open} />
              <WeekDays data={data} goal={goal?.kcal ?? null} current={todayDate} open={open} />
            </div>
          </>
        )}
        {data && !week && (
          <div className="split split-day">
            <aside>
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
              {roomy && (
                <Recent
                  entries={recentEntries(recent).slice(0, 8)}
                  disabled={!canAdd}
                  repeat={(entry) => repeat(entry, "add")}
                />
              )}
            </aside>
            <DayLog
              data={data}
              disabled={disabled}
              expanded={expanded}
              toggle={(id, show) => setExpanded((list) => (show ? [...list, id] : list.filter((x) => x !== id)))}
              adding={action?.mode === "add" && form(null, action.repeat)}
              editing={action?.mode === "edit" ? { id: action.entry.id, form: form(action.entry) } : null}
              add={() => add("add-first")}
              edit={(entry) => start({ mode: "edit", entry, zone })}
              repeat={(entry) => repeat(entry, "add")}
              remove={(entry) => start({ mode: "delete", entry, zone })}
              more={() => void load({ previous: data })}
            />
          </div>
        )}
      </div>
      {action?.mode === "delete" && (
        <DeleteFood db={db} zone={action.zone} online={online} entry={action.entry} cancel={cancel} finish={finish} />
      )}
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
              toast({ title: saved.kcal ? "Daily goal saved." : "Daily goal cleared.", variant: "success" });
            }
            if (reload) refresh();
            focus("daily-goal");
          }}
        />
      )}
    </Shell>
  );
}

function Loading({ week }: { week: boolean }) {
  return (
    <div className={week ? "split split-week" : "split split-day"} aria-hidden="true">
      <Skeleton className="loading-block" />
      <div className="loading-rows">
        {[1, 2, 3, 4].map((row) => (
          <Skeleton key={row} />
        ))}
      </div>
    </div>
  );
}

// Suggestions are a convenience. If they cannot be read, the open day's own
// entries still work and nothing else depends on them.
function useRecent(db: Client, wanted: boolean, ending: string, shown: Entry[] = []) {
  const [read, setRead] = useState<{ entries: Entry[]; ending: string; at: number }>();
  const stale = !read || read.ending !== ending || Date.now() - read.at > recentLifetime;
  useEffect(() => {
    if (!wanted || !stale) return;
    let current = true;
    void readRecent(db, ending)
      .catch(() => [])
      .then((entries) => current && setRead({ entries, ending, at: Date.now() }));
    return () => {
      current = false;
    };
  }, [db, wanted, stale, ending]);
  return [...shown, ...(read?.entries ?? [])];
}
