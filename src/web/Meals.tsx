import { useState, type ReactNode } from "react";
import { local, type Period, type Entry } from "../shared/meal.js";
import { mealCount, shift, today } from "./history.js";
import { Icon } from "./Icon.js";
import { Estimate, Items, Modal, kcal, pretty } from "./ui.js";
import supper from "./supper.svg?no-inline";

const short = (day: string) => pretty(day, { month: "short", day: "numeric" });
const dateOnly = { weekday: "short", month: "short", day: "numeric" } as const;

export function DateControls({
  day,
  week,
  select,
  refresh,
  disabled,
}: {
  day: string;
  week: boolean;
  select: (day: string) => void;
  refresh: () => void;
  disabled: boolean;
}) {
  const [picking, setPicking] = useState(false);
  const step = week ? 7 : 1;
  const unit = week ? "week" : "day";
  const close = () => setPicking(false);
  return (
    <div className="tools">
      <div className="dates">
        <button
          className="icon"
          aria-label={"Previous " + unit}
          disabled={day < shift("0001-01-07", step)}
          onClick={() => select(shift(day, -step))}
        >
          <Icon name="prev" />
        </button>
        <button
          className="pick"
          aria-label={`Choose ${week ? "end " : ""}date, ${pretty(day)}`}
          onClick={() => setPicking(true)}
        >
          <Icon name="date" />
          {week ? "To " : ""}
          {pretty(day)}
        </button>
        <button
          className="icon"
          aria-label={"Next " + unit}
          disabled={day > shift("9999-12-31", -step)}
          onClick={() => select(shift(day, step))}
        >
          <Icon name="next" />
        </button>
      </div>
      <button
        className="icon"
        disabled={disabled}
        onClick={refresh}
        aria-label={week ? "Refresh history" : "Refresh journal"}
      >
        <Icon name="refresh" />
      </button>
      {picking && (
        <Modal
          title={week ? "Choose ending date" : "Choose a day"}
          cancel={close}
          actions={
            <>
              <button type="button" className="outline" onClick={close}>
                Cancel
              </button>
              <button type="submit" className="primary" form="date-picker">
                Apply
              </button>
            </>
          }
        >
          <form
            id="date-picker"
            onSubmit={(event) => {
              event.preventDefault();
              const next = event.currentTarget.elements.namedItem("day") as HTMLInputElement;
              close();
              select(next.value);
            }}
          >
            <label>
              {week ? "Ending date" : "Date"}
              <input
                data-first
                name="day"
                type="date"
                required
                min="0001-01-07"
                max="9999-12-31"
                defaultValue={day}
              />
            </label>
          </form>
        </Modal>
      )}
    </div>
  );
}

export function Summary({
  data,
  day,
  week,
  open,
  history,
  children,
}: {
  children?: ReactNode;
  data: Period;
  day: string;
  week: boolean;
  open: (day: string) => void;
  history: () => void;
}) {
  const total = data.total_kcal === null ? null : kcal(data.total_kcal);
  const count = mealCount(data);
  const current = today(data.timezone);
  const start = shift(day, -6);
  const first = start.slice(0, 4) === day.slice(0, 4) ? short(start) : pretty(start);
  return (
    <aside>
      <div className="hero">
        <div className="summary">
          <div className="kicker">{week ? "7-day estimate" : "Estimated total"}</div>
          {total === null ? (
            <h2>No meals yet</h2>
          ) : (
            <div className="metric">
              <strong className={total.length > 5 ? "sum compact" : "sum"}>{total}</strong>
              <span className="unit">kcal</span>
            </div>
          )}
          <p className="detail">
            {week && (
              <>
                {first} – {pretty(day, { month: "short", day: "numeric", year: "numeric" })} ·{" "}
              </>
            )}
            {count} {count === 1 ? "meal" : "meals"}
            {!week && <> · {day === current ? "Today" : short(day)}</>}
          </p>
        </div>
        <img src={supper} alt="" />
        <div className="hero-foot">
          <button onClick={week ? () => open(day) : history}>
            {week ? "Open " + short(day) : "View 7-day history"} <Icon name="arrow" />
          </button>
        </div>
      </div>
      {children}
      <div className="local">
        <Icon name="clock" /> {data.timezone}
        {day !== current && (
          <button className="soft" onClick={() => open(current)}>
            Today
          </button>
        )}
      </div>
    </aside>
  );
}

export function DailyEstimates({ data, open }: { data: Period; open: (day: string) => void }) {
  const peak = Math.max(...data.days.map((d) => d.total_kcal ?? 0));
  return (
    <div className="panel table-wrap">
      <table>
        <caption>Daily estimates</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Meals</th>
            <th className="track" aria-hidden="true" />
            <th scope="col">Est. kcal</th>
          </tr>
        </thead>
        <tbody>
          {data.days.map(({ day, count, total_kcal }) => (
            <tr key={day}>
              <th scope="row">
                <button id={"day-" + day} onClick={() => open(day)} aria-label={"Open " + pretty(day)}>
                  {pretty(day, dateOnly)}
                </button>
              </th>
              <td>{count || "—"}</td>
              <td className="track" aria-hidden="true">
                {total_kcal !== null && total_kcal > 0 && (
                  <svg aria-hidden="true">
                    <rect width={(total_kcal / peak) * 100 + "%"} height="11" />
                  </svg>
                )}
              </td>
              <td>{total_kcal === null ? "No entries" : kcal(total_kcal)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="small">Only recorded meals are counted. A day without entries has no estimate.</p>
    </div>
  );
}

type MealListProps = {
  data: Period;
  week: boolean;
  disabled: boolean;
  expanded: string[];
  toggle: (id: string, open: boolean) => void;
  edit: (entry: Entry | null, remove?: boolean) => void;
  more: () => void;
  agents: () => void;
};

export function MealList({ data, week, disabled, expanded, toggle, edit, more, agents }: MealListProps) {
  return (
    <section className="meal-list">
      <div className="between">
        <h2 id="meals" tabIndex={-1}>
          {week ? "All meals" : "Meals"}
        </h2>
        {!week && (
          <button id="add" className="primary" disabled={disabled} onClick={() => edit(null)}>
            <Icon name="add" />
            Add meal
          </button>
        )}
      </div>
      {!data.meals.length && (
        <div className="panel stack empty">
          <span className="medallion">
            <Icon name="bowl" />
          </span>
          <h3>{week ? "No meals this week" : "Nothing recorded for this day"}</h3>
          <p className="muted">
            {week
              ? "Choose another week or open a day to add a meal."
              : "Add a meal here or connect an agent to save meals you confirm."}
          </p>
          <button className="soft" onClick={agents}>
            <Icon name="agents" />
            Connect an agent
          </button>
        </div>
      )}
      {data.meals.map((meal) => {
        const { time } = local(meal.occurred_at, data.timezone);
        const symbol = time < "05:00" || time >= "17:00" ? "night" : time < "12:00" ? "morning" : "noon";
        const open = expanded.includes(meal.id);
        return (
          <details
            className="meal"
            key={meal.id}
            open={open}
            onToggle={(event) => {
              if (open !== event.currentTarget.open) toggle(meal.id, event.currentTarget.open);
            }}
          >
            <summary id={"meal-" + meal.id}>
              <span className={"stamp " + symbol}>
                <Icon name={symbol} />
              </span>
              <span className="meal-title">
                <b>{meal.label}</b>
                <time className="time" dateTime={meal.occurred_at}>
                  {week && short(meal.day) + " · "}
                  {time}
                </time>
              </span>
              <Estimate value={meal.total_kcal} />
              <Icon name="down" />
            </summary>
            <div className="meal-body">
              <Items meal={meal} />
              <footer>
                <button disabled={disabled} onClick={() => edit(meal)} aria-label={"Edit " + meal.label}>
                  <Icon name="edit" />
                  Edit
                </button>
                <button
                  className="danger-ink"
                  disabled={disabled}
                  onClick={() => edit(meal, true)}
                  aria-label={"Delete " + meal.label}
                >
                  <Icon name="delete" />
                  Delete
                </button>
              </footer>
            </div>
          </details>
        );
      })}
      {data.has_more && (
        <button className="outline" disabled={disabled} onClick={more}>
          Load more · {data.meals.length} of {mealCount(data)}
        </button>
      )}
      {data.meals.length > 0 && (
        <p className="small">Estimates are rounded after adding. Portions and kcal are entered separately.</p>
      )}
    </section>
  );
}
