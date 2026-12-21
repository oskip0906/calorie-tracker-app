import { lazy, Suspense, useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { User } from "@supabase/supabase-js";
import { estimate, local, timestamp, type Entry, type Period } from "../shared/meal.js";
import { Connections } from "./Connections.js";
const Editor = lazy(() => import("./Editor.js").then(({ Editor }) => ({ default: Editor })));
import { Icon } from "./Icon.js";
import { focus, Heading, Items, Modal, Notice, NumberLabel, type Client } from "./ui.js";

const views = ["Today", "History", "Connections"] as const;
type View = (typeof views)[number];
type Route = { view: View; day: string; code: string };
function initial(zone: string): Route {
  const [, code] = location.hash.split("/");
  return {
    view: views.find((v) => location.hash.toLowerCase().startsWith("#" + v.toLowerCase())) ?? "Today",
    day: history.state?.day ?? local(new Date().toISOString(), zone).date,
    code: code ?? "",
  };
}
function shifted(day: string, n: number) {
  const date = new Date(day + "T00:00Z");
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}
function pretty(
  day: string,
  opts: Intl.DateTimeFormatOptions = { weekday: "short", month: "short", day: "numeric", year: "numeric" },
) {
  return new Date(day + "T00:00Z").toLocaleDateString("en-US", { ...opts, timeZone: "UTC" });
}
const short = (day: string) => pretty(day, { month: "short", day: "numeric" });

function Week({ data, choose }: { data: Period; choose: (day: string) => void }) {
  const peak = Math.max(...data.days.map((d) => d.total_kcal ?? 0), 1);
  return (
    <figure className="card">
      <figcaption>
        <b>Daily estimates · kcal</b>
      </figcaption>
      <div className="graph">
        {data.days.map((d) => (
          <button
            key={d.day}
            onClick={() => choose(d.day)}
            aria-label={
              pretty(d.day) +
              ", " +
              (d.total_kcal == null
                ? "No recorded entries"
                : estimate(d.total_kcal).replace("~", "about ").replace("kcal", "kilocalories"))
            }
          >
            <span className="barzone">
              {d.total_kcal == null ? (
                "—"
              ) : (
                <i className="column" style={{ height: Math.max(2, (d.total_kcal * 110) / peak) }} />
              )}
            </span>
            <span className="days">{pretty(d.day, { weekday: "short" })}</span>
            {Number(d.day.slice(-2))}
          </button>
        ))}
      </div>
      <p className="sub line">
        A dash means no recorded entries. The sum includes meals beyond the visible list.
      </p>
    </figure>
  );
}
function Table({ data, choose }: { data: Period; choose: (day: string) => void }) {
  return (
    <div className="card tableCard">
      <table>
        <caption>Recorded estimates</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Estimate</th>
            <th scope="col">Meals</th>
          </tr>
        </thead>
        <tbody>
          {data.days.map((d) => (
            <tr key={d.day}>
              <th scope="row">
                <button id={"day-" + d.day} onClick={() => choose(d.day)}>
                  {short(d.day)}
                </button>
              </th>
              <td>{d.total_kcal == null ? "No recorded entries" : <NumberLabel value={d.total_kcal} />}</td>
              <td>{d.count || "—"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
export function Journal({
  db,
  user,
  initialZone,
  online,
  refreshAccess,
}: {
  db: Client;
  user: User;
  initialZone: string;
  online: boolean;
  refreshAccess: () => void;
}) {
  const [zone, setZone] = useState(initialZone);
  const [route, setRoute] = useState(() => initial(zone)),
    { day, view, code } = route;
  const week = view === "History";
  const [data, setData] = useState<Period>(),
    [checked, setChecked] = useState("");
  const [busy, setBusy] = useState(false),
    [failure, setFailure] = useState<"read" | "more" | null>(null);
  const [message, notify] = useState(""),
    [moved, setMoved] = useState("");
  const [picker, setPicker] = useState("");
  const [editor, setEditor] = useState<{ entry: Entry | null; remove: boolean } | null>(null);
  const [expanded, setExpanded] = useState<string[]>([]);
  const request = useRef(0);
  const restore = useRef<{ scroll: number; target: string } | null>(null);
  const nav = useRef<HTMLDivElement | null>(null);
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    nav.current = document.querySelector("#navigation");
    setMounted(true);
    focus("heading");
  }, []);
  const load = useCallback(
    async (previous?: Period, pages = 1, after?: string) => {
      if (view === "Connections" || !navigator.onLine) return;
      const seq = ++request.current;
      setBusy(true);
      setFailure(null);
      let rows = previous;
      try {
        for (let i = 0; i < pages; i++) {
          const last = rows?.meals.at(-1);
          const r = await db.rpc("history", {
            ending: day,
            week,
            cursor_id: last?.id ?? null,
            cursor_time: last?.occurred_at ?? null,
          });
          if (seq !== request.current) return;
          if (r.status === 401) {
            refreshAccess();
            return;
          }
          if (r.error || !r.data) throw Error();
          const result = r.data as Period;
          if (rows && result.version !== rows.version) {
            notify("Entries changed. Refreshing the selection.");
            void load();
            return;
          }
          rows = rows ? { ...result, meals: [...rows.meals, ...result.meals] } : result;
          if (!rows.has_more) break;
        }
        if (!rows) return;
        setData(rows);
        setZone(rows.timezone);
        setChecked(new Date().toISOString());
        if (previous) {
          const first = rows.meals[previous.meals.length];
          if (first) focus("meal-" + first.id);
          notify(rows.has_more ? "More meals loaded." : "All meals loaded.");
        } else if (after) focus(rows.meals.some((m) => "meal-" + m.id === after) ? after : "meals");
        if (restore.current) {
          const saved = restore.current;
          restore.current = null;
          requestAnimationFrame(() => {
            window.scrollTo(0, saved.scroll);
            document.getElementById(saved.target)?.focus({ preventScroll: true });
          });
        }
      } catch {
        if (seq === request.current) setFailure(previous ? "more" : "read");
      } finally {
        if (seq === request.current) setBusy(false);
      }
    },
    [day, view, week, db],
  );
  function navigate(next: Route, back = false) {
    if (!back) {
      history.replaceState(
        {
          day,
          expanded,
          scroll: window.scrollY,
          target: document.activeElement?.id,
          pages: Math.ceil((data?.meals.length ?? 0) / 20),
        },
        "",
      );
      history.pushState({ day: next.day }, "", "#" + next.view.toLowerCase());
    }
    request.current++;
    setExpanded(back ? (history.state?.expanded ?? []) : []);
    restore.current =
      back && history.state?.target ? { target: history.state.target, scroll: history.state.scroll } : null;
    setData(undefined);
    setChecked("");
    setFailure(null);
    setBusy(false);
    setRoute(next);
    setPicker("");
    notify("");
    setMoved("");
    window.scrollTo(0, 0);
    focus("heading");
  }
  function go(next: View, date = day) {
    if (next === view && date === day) {
      focus("heading");
      return;
    }
    navigate({ view: next, day: date, code: "" });
  }
  useEffect(() => {
    const pop = () => {
      if (!editor) navigate(initial(zone), true);
    };
    window.addEventListener("popstate", pop);
    return () => window.removeEventListener("popstate", pop);
  });
  useEffect(() => {
    if (online) void load(undefined, history.state?.pages || 1);
    else setBusy(false);
    return () => {
      request.current++;
    };
  }, [route, online, load]);
  function edit(entry: Entry | null, remove = false) {
    history.pushState({ ...history.state, day, editing: true }, "");
    setEditor({ entry, remove });
  }
  function dismiss() {
    // Ignore our own history traversal when closing the editor.
    if (history.state?.editing) {
      window.addEventListener("popstate", (e) => e.stopImmediatePropagation(), { capture: true, once: true });
      history.back();
    }
    setEditor(null);
  }
  function finish(text: string, saved?: Entry) {
    const id = editor?.entry?.id;
    const index = data?.meals.findIndex((m) => m.id === id) ?? -1;
    const next = data?.meals[index + 1] ?? data?.meals[index - 1];
    const date = saved ? local(saved.occurred_at, zone).date : "";
    const target =
      saved && (date === day || (week && date >= shifted(day, -6) && date <= day)) ? saved : next;
    dismiss();
    notify(text);
    setMoved(date && date !== day ? date : "");
    void load(
      undefined,
      Math.max(1, Math.ceil((data?.meals.length ?? 0) / 20)),
      target ? "meal-" + target.id : "meals",
    );
  }
  const recorded = data?.days.filter((d) => d.count).length ?? 0;
  const choose = (date: string) => go("Today", date);
  const disabled = !!failure || !online || busy;
  return (
    <>
      {mounted &&
        nav.current &&
        createPortal(
          <nav className="nav" aria-label="Primary">
            {views.map((v) => (
              <a
                key={v}
                id={"nav-" + v}
                href={"#" + v.toLowerCase()}
                aria-current={view === v ? "page" : undefined}
                onClick={(e) => {
                  e.preventDefault();
                  go(v);
                }}
              >
                <Icon name={v} />
                {v}
              </a>
            ))}
          </nav>,
          nav.current,
        )}
      {view === "Connections" ? (
        <Connections
          db={db}
          user={user}
          zone={zone}
          changeZone={setZone}
          refresh={refreshAccess}
          online={online}
          code={code}
        />
      ) : (
        <>
          <Heading
            right={
              <button
                className="smallbtn"
                disabled={busy || !online}
                onClick={() => void load(undefined, Math.max(1, Math.ceil((data?.meals.length ?? 0) / 20)))}
              >
                <Icon name="refresh" />
                {busy ? "Refreshing…" : "Refresh"}
              </button>
            }
          >
            {view}
          </Heading>
          <div className={"cols " + (week ? "history" : "")}>
            <section className="side stack">
              <div className="stack tight">
                <div className="date split">
                  <button
                    aria-label="Previous day"
                    disabled={day <= "0001-01-08"}
                    onClick={() => go(view, shifted(day, -1))}
                  >
                    <Icon name="prev" />
                  </button>
                  <button className="choose" onClick={() => setPicker(day)}>
                    <Icon name="calendar" />
                    {week
                      ? short(shifted(day, -6)) +
                        " – " +
                        pretty(day, { year: "numeric", month: "short", day: "numeric" })
                      : pretty(day)}
                  </button>
                  <button
                    aria-label="Next day"
                    disabled={day >= "9999-12-31"}
                    onClick={() => go(view, shifted(day, 1))}
                  >
                    <Icon name="next" />
                  </button>
                </div>
                <div className="zone">
                  <Icon name="zone" />
                  {zone}
                </div>
              </div>
              <div role="status" className={message ? "" : "sr"}>
                {message && (
                  <Notice kind="ok">
                    {message}
                    {moved && <button onClick={() => choose(moved)}>View on {short(moved)}</button>}
                  </Notice>
                )}
              </div>
              {(failure || !online) && (
                <Notice kind="warn">
                  <strong>{data ? "History may be out of date" : "History unavailable"}</strong>
                  {checked && <>Last checked {timestamp(checked, zone)}</>}
                  <button disabled={!online} onClick={() => void load(failure === "more" ? data : undefined)}>
                    {failure === "more" ? "Retry page" : "Retry"}
                  </button>
                </Notice>
              )}
              {data && (
                <>
                  {data.total_kcal === null ? (
                    <Notice>
                      <strong>{week ? "No entries recorded for these dates" : "No recorded entries"}</strong>
                      {week ? (
                        <button onClick={() => setPicker(day)}>Change date</button>
                      ) : (
                        <button onClick={() => go("Connections")}>Connections</button>
                      )}
                    </Notice>
                  ) : (
                    <div className="card hero">
                      <div className="cap">{week ? "Recorded 7-day sum" : "Estimated total"}</div>
                      <NumberLabel hero value={data.total_kcal} />
                      <p className="sub">
                        {week
                          ? recorded +
                            (recorded === 1 ? " recorded day · " : " recorded days · ") +
                            (7 - recorded) +
                            " without entries"
                          : data.days[0]!.count + (data.days[0]!.count === 1 ? " meal" : " meals")}
                      </p>
                    </div>
                  )}
                  {week ? (
                    <Week data={data} choose={choose} />
                  ) : (
                    <button id="add" className="primary" disabled={disabled} onClick={() => edit(null)}>
                      Add meal
                    </button>
                  )}
                  <aside className="card">
                    <h3>About estimates</h3>
                    <p className="sub">
                      ~ marks an estimate. Totals add the values in your saved meals before rounding.
                    </p>
                    {!week && (
                      <button className="left" onClick={() => go("History")}>
                        <Icon name="History" />
                        View 7-day history
                      </button>
                    )}
                  </aside>
                </>
              )}
            </section>
            <section className="stack">
              {week && data && <Table data={data} choose={choose} />}
              <div className="split">
                <h2 id="meals" tabIndex={-1}>
                  Meals
                </h2>
                <small>{week ? "Newest first" : short(day)}</small>
              </div>
              {!data && busy && <p>Loading meals…</p>}
              {data && !data.meals.length && <p>No entries yet for this selection.</p>}
              {!!data?.meals.length && (
                <div className="card mealList">
                  {data.meals.map((m) => (
                    <details
                      key={m.id}
                      open={expanded.includes(m.id)}
                      onToggle={(e) => {
                        const open = e.currentTarget.open;
                        setExpanded((list) =>
                          open
                            ? list.includes(m.id)
                              ? list
                              : [...list, m.id]
                            : list.filter((id) => id !== m.id),
                        );
                      }}
                    >
                      <summary id={"meal-" + m.id}>
                        <div className="split">
                          <div className="row">
                            <time dateTime={m.occurred_at}>
                              {week ? short(m.day) + " · " : ""}
                              {local(m.occurred_at, zone).time}
                            </time>
                            <span className="cap light">{m.label}</span>
                          </div>
                          <div className="row">
                            <NumberLabel value={m.total_kcal} />
                            <Icon name="down" />
                          </div>
                        </div>
                        <h3>{m.items.map((i) => i.food).join(" & ")}</h3>
                      </summary>
                      <div className="mealBody stack">
                        <Items meal={m} />
                        <div className="row">
                          <button className="smallbtn" disabled={disabled} onClick={() => edit(m)}>
                            <Icon name="edit" />
                            Edit
                          </button>
                          <button
                            className="smallbtn dangerLink"
                            disabled={disabled}
                            onClick={() => edit(m, true)}
                          >
                            <Icon name="delete" />
                            Delete
                          </button>
                        </div>
                      </div>
                    </details>
                  ))}
                </div>
              )}
              {data?.has_more && (
                <button className="outline" disabled={disabled} onClick={() => void load(data)}>
                  Load more
                </button>
              )}
            </section>
          </div>
          {picker && (
            <Modal title={week ? "Choose ending date" : "Choose a day"} cancel={() => setPicker("")}>
              <form
                className="stack"
                onSubmit={(e) => {
                  e.preventDefault();
                  setPicker("");
                  go(view, picker);
                }}
              >
                <label className="label">
                  Date
                  <input
                    required
                    type="date"
                    min="0001-01-08"
                    max="9999-12-31"
                    value={picker === "empty" ? "" : picker}
                    onChange={(e) => setPicker(e.target.value || "empty")}
                  />
                </label>
                <button className="primary">Apply</button>
                <button type="button" className="outline" onClick={() => setPicker("")}>
                  Cancel
                </button>
              </form>
            </Modal>
          )}
          {editor && (
            <Suspense fallback={<p role="status">Opening meal…</p>}>
              <Editor
                {...editor}
                db={db}
                date={day}
                zone={zone}
                online={online}
                finish={finish}
                cancel={dismiss}
              />
            </Suspense>
          )}
        </>
      )}
    </>
  );
}
