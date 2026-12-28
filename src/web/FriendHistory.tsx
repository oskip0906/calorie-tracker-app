import { useEffectEvent, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/teddyui/button";
import { DatePicker } from "@/components/teddyui/date-picker";
import { Icon } from "@/components/teddyui/icon";
import { Heading } from "@/components/teddyui/text";
import { pageSize, progress, type Friend, type FriendHistory } from "../shared/friends.js";
import { canStep, weekLabel } from "./DateNav.js";
import { entryCount, pretty, toDate, toDay } from "./format.js";
import { shift } from "./history.js";
import { IconButton, Notice, type Client } from "./ui.js";

const amount = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 3 });

function Stats({ report }: { report: FriendHistory }) {
  const { days, logged, goal, today } = report;
  const max = Math.max(1, ...days.map((d) => d.kcal ?? 0));
  return (
    <>
      <div className="friend-progress">
        <small>Today · {pretty(today)}</small>
        <Heading level={3} size={3}>
          {progress(report)}
        </Heading>
        <p>
          {logged === null ? "No entries" : amount(logged) + " kcal logged"} ·{" "}
          {goal === null ? "No goal set" : amount(goal) + " kcal goal"}
        </p>
      </div>
      <table className="shared-week">
        <caption>
          {weekLabel(days[6]!.date)} · {days[6]!.date.slice(0, 4)}
        </caption>
        <thead>
          <tr>
            <th>Date</th>
            <th aria-label="Relative total" />
            <th>Calories</th>
          </tr>
        </thead>
        <tbody>
          {days.map(({ date, kcal, count }) => (
            <tr key={date}>
              <th scope="row">
                <time dateTime={date}>
                  {date === today ? "Today" : pretty(date, { month: "short", day: "numeric" })}
                </time>
                <small>{entryCount(count)}</small>
              </th>
              <td>
                <svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                  <rect width="100" height="6" rx="3" className="shared-track" />
                  {kcal !== null && <rect width={(100 * kcal) / max} height="6" rx="3" />}
                </svg>
              </td>
              <td>{kcal === null ? "No logs" : amount(kcal) + " kcal"}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </>
  );
}

type Props = { db: Client; peer: Friend; onRename: (name: string) => void; onUnavailable: () => void };

export default function History({ db, peer, onRename, onUnavailable }: Props) {
  const [ending, setEnding] = useState<string | null>(null);
  const [page, setPage] = useState(0);
  const [report, setReport] = useState<FriendHistory>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const focusTarget = useRef<string | null>(null);
  // A new label for this relationship must not restart the read or its expiry timer.
  const unavailable = useEffectEvent(onUnavailable);
  const checkName = useEffectEvent((name: string) => {
    if (name !== peer.name) onRename(name);
  });
  useLayoutEffect(() => {
    if (!report || !focusTarget.current) return;
    document.getElementById(focusTarget.current)?.focus();
    focusTarget.current = null;
  }, [report]);
  useLayoutEffect(() => {
    const controller = new AbortController();
    let timer: number, expiry: number;
    setFailed(false);
    setReport(undefined);
    async function load() {
      if (document.hidden || !navigator.onLine) return;
      const deadline = Math.min(Date.now() + 15000, db.expiresAt());
      const result = await db.rpc("friend_history", { id: peer.id, ending, page }, controller.signal);
      if (controller.signal.aborted || document.hidden || !navigator.onLine) return;
      if (result.status === 404) return unavailable();
      const ttl = deadline - Date.now();
      if (result.error || ttl <= 0) {
        setReport(undefined);
        setFailed(true);
        return;
      }
      checkName(result.data.name);
      clearTimeout(expiry);
      if (page > 0 && result.data.meals.length === 0) {
        setPage(0);
        return;
      }
      setReport(result.data);
      // Refresh before the deadline without displacing focus. A slow or
      // suspended request cannot extend the old screen's lifetime.
      expiry = window.setTimeout(() => setReport(undefined), ttl);
      timer = window.setTimeout(load, Math.max(500, ttl - 3000));
    }
    void load();
    return () => {
      controller.abort();
      clearTimeout(timer);
      clearTimeout(expiry);
    };
  }, [db, peer.id, ending, page, retry]);
  function goToPage(next: number) {
    focusTarget.current = "friend-meals";
    setPage(next);
  }
  function select(day: string | null, focus = "friend-date") {
    if (day === ending && page === 0) return;
    focusTarget.current = focus;
    setPage(0);
    setEnding(day);
  }
  if (failed)
    return (
      <Notice kind="warning">
        Couldn’t verify access.{" "}
        <Button variant="link" onClick={() => setRetry((n) => n + 1)}>
          Retry
        </Button>
      </Notice>
    );
  if (!report) return <p role="status">Checking access…</p>;
  const { today, days, meals } = report;
  const end = days[6]!.date;
  const count = days.reduce((sum, d) => sum + d.count, 0);
  return (
    <div className="friends-grid">
      <section className="stack">
        <div className="row" role="group" aria-label="Choose week">
          <IconButton
            id="previous-week"
            label="Previous week"
            icon="chevron-left"
            disabled={!canStep(end, -7)}
            onClick={() => select(shift(end, -7), "previous-week")}
          />
          <DatePicker
            id="friend-date"
            aria-label="Week ending"
            value={toDate(end)}
            endMonth={toDate(today)}
            calendarProps={{ today: toDate(today) }}
            disabledDays={[{ after: toDate(today) }, { before: toDate("0001-01-07") }]}
            onValueChange={(d) => d && select(toDay(d) === today ? null : toDay(d))}
            render={<Button variant="outline" />}
          >
            <Icon name="calendar" />
            {pretty(end, { month: "short", day: "numeric", year: "numeric" })}
          </DatePicker>
          <IconButton
            id="next-week"
            label="Next week"
            icon="chevron-right"
            disabled={end >= today}
            onClick={() => (shift(end, 7) >= today ? select(null) : select(shift(end, 7), "next-week"))}
          />
          {end !== today && (
            <Button variant="ghost" onClick={() => select(null)}>
              Today
            </Button>
          )}
        </div>
        <Stats report={report} />
      </section>
      <section className="stack tight friend-meals">
        <div className="between">
          <Heading id="friend-meals" tabIndex={-1} level={3} size={4}>
            Meals
          </Heading>
          <small>
            {entryCount(count)}
            {count > pageSize && " · Page " + (page + 1) + " of " + Math.ceil(count / pageSize)}
          </small>
        </div>
        {!count && <p>No meals logged this week.</p>}
        {meals.map((m, index) => (
          <div className="friend-row stack tight" key={index}>
            <div className="between">
              <strong>{pretty(m.date)}</strong>
              <strong>{amount(m.kcal)} kcal</strong>
            </div>
            {m.items.map((item, i) => (
              <div className="between" key={i}>
                <span>
                  <bdi>{item.food}</bdi>
                  <small>
                    <bdi>{item.portion}</bdi>
                  </small>
                </span>
                <span>{amount(item.kcal)} kcal</span>
              </div>
            ))}
          </div>
        ))}
        {(page > 0 || count > pageSize) && (
          <div className="between">
            <Button variant="outline" disabled={!page} onClick={() => goToPage(page - 1)}>
              Previous meals
            </Button>
            <Button
              variant="outline"
              disabled={(page + 1) * pageSize >= count}
              onClick={() => goToPage(page + 1)}
            >
              Next meals
            </Button>
          </div>
        )}
      </section>
    </div>
  );
}
