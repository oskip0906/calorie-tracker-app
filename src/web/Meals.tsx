import { Fragment, useEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { local, type Entry, type Period } from "../shared/meal.js";
import { mealCount, shift } from "./history.js";
import { Icon } from "./Icon.js";
import { weekSummary } from "./progress.js";
import { Estimate, Heading, kcal, pretty } from "./ui.js";

const monthDay = { month: "short", day: "numeric" } as const;
const dateOnly = { weekday: "short", ...monthDay } as const;
const entries = (n: number) => (n === 1 ? "entry" : "entries");

function weekLabel(day: string) {
  const start = shift(day, -6);
  const crosses = start.slice(0, 4) !== day.slice(0, 4);
  const options = crosses ? ({ ...monthDay, year: "numeric" } as const) : monthDay;
  return `${pretty(start, options)} – ${pretty(day, options)}`;
}

type ToolbarProps = {
  day: string;
  current: string;
  week: boolean;
  select: (day: string) => void;
  refresh: () => void;
  disabled: boolean;
  children?: ReactNode;
};

export function DateToolbar({ day, current, week, select, refresh, disabled, children }: ToolbarProps) {
  const step = week ? 7 : 1;
  const unit = week ? "week" : "day";
  const isToday = day === current;
  const year = day.slice(0, 4);
  const full = pretty(day, { weekday: "long", month: "long", day: "numeric" });
  const near = week ? null : day === shift(current, -1) ? "Yesterday" : day === shift(current, 1) ? "Tomorrow" : null;
  const refreshLabel = week ? "Refresh history" : "Refresh journal";
  const short = pretty(day, dateOnly);

  return (
    <div className="toolbar">
      <div className="toolbar-date">
        <Heading page={unit}>
          <span className="sr">{week ? "History, " : "Food journal, "}</span>
          {week ? (
            weekLabel(day)
          ) : isToday ? (
            "Today"
          ) : (
            <>
              <span className="wide">{full}</span>
              <span className="narrow">{short}</span>
            </>
          )}
        </Heading>
        <p className="toolbar-sub">
          {isToday ? (
            week ? (
              "Last 7 days"
            ) : (
              <>
                <span className="wide">{full}</span>
                <span className="narrow">{short}</span>
              </>
            )
          ) : (
            <>
              <span className="toolbar-context">{near ?? year}</span>
              <button className="text-link" onClick={() => select(current)}>
                Go to today
              </button>
            </>
          )}
        </p>
      </div>
      <div className="toolbar-actions">
        <button
          className="icon"
          aria-label={"Previous " + unit}
          title={"Previous " + unit}
          disabled={day < shift("0001-01-07", step)}
          onClick={() => select(shift(day, -step))}
        >
          <Icon name="prev" />
        </button>
        <span className="date-picker icon" title="Choose date">
          <Icon name="calendar" />
          <input
            type="date"
            aria-label={`Choose ${week ? "end " : ""}date, ${pretty(day)}`}
            min="0001-01-07"
            max="9999-12-31"
            value={day}
            onClick={(event) => {
              try {
                event.currentTarget.showPicker?.();
              } catch {
                // Native picker opens on focus/click in browsers without showPicker.
              }
            }}
            onChange={(event) => {
              const next = event.currentTarget.value;
              if (next) select(next);
            }}
            onKeyDown={(event) => {
              if (event.key === "Enter") select(day);
            }}
          />
        </span>
        <button
          className="icon"
          aria-label={"Next " + unit}
          title={"Next " + unit}
          disabled={day > shift("9999-12-31", -step)}
          onClick={() => select(shift(day, step))}
        >
          <Icon name="next" />
        </button>
        <button
          className="icon refresh"
          disabled={disabled}
          onClick={refresh}
          aria-label={refreshLabel}
          title={refreshLabel}
        >
          <Icon name="refresh" />
        </button>
        {children}
      </div>
    </div>
  );
}

export function WeekSummary({ data }: { data: Period }) {
  const { average, logged } = weekSummary(data);
  const count = mealCount(data);
  return (
    <dl className="summary week-summary" aria-label="7-day summary">
      <div>
        <dt>Average per logged day</dt>
        <dd>
          <strong className="sum">{average === null ? "–" : kcal(average)}</strong>
          <span className="unit"> kcal</span>
        </dd>
      </div>
      <div>
        <dt>Period total</dt>
        <dd>
          <strong>{data.total_kcal === null ? "–" : kcal(data.total_kcal)}</strong> kcal
          <span className="detail">
            {" "}
            · {count} {entries(count)}
          </span>
        </dd>
      </div>
      <div>
        <dt>Days logged</dt>
        <dd>
          <strong>
            {logged}/{data.days.length}
          </strong>
        </dd>
      </div>
    </dl>
  );
}

export function DailyEstimates({
  data,
  current,
  open,
}: {
  data: Period;
  current?: string;
  open: (day: string) => void;
}) {
  const peak = Math.max(...data.days.map((d) => d.total_kcal ?? 0));
  const amount = (total: number) => (total > 0 && total < 0.5 ? "<1" : kcal(total));
  return (
    <>
      <table className="history-table">
        <caption className="sr">Daily estimates</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col" className="col-count">
              Entries
            </th>
            <th className="track" aria-hidden="true" />
            <th scope="col">kcal</th>
          </tr>
        </thead>
        <tbody>
          {data.days.map(({ day, count, total_kcal }) => {
            const pct = total_kcal !== null && total_kcal > 0 ? (total_kcal / peak) * 100 : 0;
            return (
              <tr key={day} className={total_kcal === null ? "unlogged" : undefined}>
                <th scope="row">
                  <button
                    id={"day-" + day}
                    className="day-link"
                    onClick={() => open(day)}
                    aria-label={"Open " + pretty(day)}
                  >
                    <span>{pretty(day, dateOnly)}</span>
                    {current === day && <span className="today-mark">Today</span>}
                    <Icon name="next" />
                  </button>
                </th>
                <td className="col-count">
                  {count > 0 && (
                    <>
                      {count}
                      <span className="narrow"> {entries(count)}</span>
                    </>
                  )}
                </td>
                <td className="track" aria-hidden="true">
                  {pct > 0 && (
                    <svg aria-hidden="true">
                      <rect width={pct + "%"} height="6" />
                    </svg>
                  )}
                </td>
                <td className="col-kcal">{total_kcal === null ? "Not logged" : amount(total_kcal)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      {peak > 0 && (
        <p className="scale-note small">Bars share one scale, from 0 to {amount(peak)} kcal.</p>
      )}
    </>
  );
}

type RowMenuProps = {
  label: string;
  disabled: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
};

function RowMenu({ label, disabled, open, onToggle, onClose, onEdit, onDelete }: RowMenuProps) {
  const wrap = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [up, setUp] = useState(false);

  useEffect(() => {
    if (!open) return;
    const rect = wrap.current!.getBoundingClientRect();
    // Leave room for the menu itself and the mobile navigation bar.
    setUp(window.innerHeight - rect.bottom < 170);
    wrap.current!.querySelector<HTMLElement>("[role=menuitem]")?.focus({ preventScroll: true });
    function outside(event: PointerEvent) {
      if (!wrap.current?.contains(event.target as Node)) onClose();
    }
    document.addEventListener("pointerdown", outside);
    return () => document.removeEventListener("pointerdown", outside);
  }, [open]);

  function keys(event: KeyboardEvent) {
    if (!open) return;
    if (event.key === "Escape" || event.key === "Tab") {
      if (event.key === "Escape") event.preventDefault();
      // Tab continues from the trigger, as if the menu had never opened.
      trigger.current?.focus();
      return onClose();
    }
    const items = [...wrap.current!.querySelectorAll<HTMLElement>("[role=menuitem]")];
    const at = items.indexOf(document.activeElement as HTMLElement);
    const next = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: -1 }[event.key];
    if (next === undefined) return;
    event.preventDefault();
    items.at(next % items.length)?.focus();
  }
  const choose = (action: () => void) => () => {
    onClose();
    action();
  };

  return (
    <div className="row-menu" role="cell" ref={wrap} onKeyDown={keys}>
      <button
        type="button"
        ref={trigger}
        className="icon menu-trigger"
        disabled={disabled}
        aria-label={`Actions for ${label}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={onToggle}
      >
        <Icon name="more" />
      </button>
      {open && (
        <div className={up ? "menu menu-up" : "menu"} role="menu" aria-label={`Actions for ${label}`}>
          <button type="button" role="menuitem" tabIndex={-1} aria-label={"Edit " + label} onClick={choose(onEdit)}>
            Edit
          </button>
          <button
            type="button"
            role="menuitem"
            tabIndex={-1}
            className="danger-ink"
            aria-label={"Delete " + label}
            onClick={choose(onDelete)}
          >
            Delete
          </button>
        </div>
      )}
    </div>
  );
}

// A one-food entry can carry a name of its own, such as "Lunch". Leave out
// names that only repeat part of the food.
function context(label: string, food: string) {
  const [a, b] = [label.trim().toLowerCase(), food.trim().toLowerCase()];
  return a.includes(b) || b.includes(a) ? null : label;
}

type MealListProps = {
  data: Period;
  disabled: boolean;
  expanded: string[];
  toggle: (id: string, open: boolean) => void;
  editingId: string | null;
  deletingId: string | null;
  adding: boolean;
  onStartAdd: (from: string) => void;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
  renderEdit: (entry: Entry) => ReactNode;
  renderDelete: (entry: Entry) => ReactNode;
  renderAdd: () => ReactNode;
  more: () => void;
};

export function AddButton({ id, disabled, onAdd }: { id: string; disabled: boolean; onAdd: (id: string) => void }) {
  return (
    <button id={id} type="button" className="primary" disabled={disabled} onClick={() => onAdd(id)}>
      <Icon name="add" />
      Add food
    </button>
  );
}

export function MealList({
  data,
  disabled,
  expanded,
  toggle,
  editingId,
  deletingId,
  adding,
  onStartAdd,
  onEdit,
  onDelete,
  renderEdit,
  renderDelete,
  renderAdd,
  more,
}: MealListProps) {
  const [menuId, setMenuId] = useState<string | null>(null);
  const editing = adding || !!editingId || !!deletingId;
  const locked = disabled || editing;

  return (
    <section className="meal-list" aria-label="Food log">
      <div className="list-head">
        <h2 id="meals">Food log</h2>
        {data.meals.length > 0 && <AddButton id="add-list" disabled={locked} onAdd={onStartAdd} />}
      </div>

      {!data.meals.length ? (
        !adding && <p className="empty-state">No entries for this day.</p>
      ) : (
        <div role="table" aria-label="Food log">
          <div role="row" className="food-row food-head">
            <span role="columnheader">Time</span>
            <span role="columnheader">Food</span>
            <span role="columnheader">Portion</span>
            <span role="columnheader" className="food-kcal">
              kcal
            </span>
            <span role="columnheader">
              <span className="sr">Actions</span>
            </span>
          </div>
          {data.meals.map((meal) => {
            const editor =
              editingId === meal.id ? renderEdit(meal) : deletingId === meal.id ? renderDelete(meal) : null;
            if (editor)
              return (
                <div role="row" key={meal.id} id={"meal-" + meal.id}>
                  <div role="cell" aria-colspan={5}>
                    {editor}
                  </div>
                </div>
              );

            const single = meal.items.length === 1 ? meal.items[0]! : null;
            const name = single?.food ?? meal.label;
            const open = !single && expanded.includes(meal.id);
            const about = single && context(meal.label, single.food);
            const showNotes = !!meal.notes && !!single;
            return (
              <Fragment key={meal.id}>
                <div
                  role="row"
                  className={open ? "food-row is-open" : "food-row"}
                  {...(single && { id: "meal-" + meal.id, tabIndex: -1 })}
                >
                  <span role="cell" className="food-time">
                    <time dateTime={meal.occurred_at}>{local(meal.occurred_at, data.timezone).time}</time>
                  </span>
                  <div role="cell" className="food-main">
                    {single ? (
                      <span className="food-name">{name}</span>
                    ) : (
                      <button
                        type="button"
                        id={"meal-" + meal.id}
                        className="food-name food-toggle"
                        aria-expanded={open}
                        onClick={() => toggle(meal.id, !open)}
                      >
                        <span>{name}</span>
                        <Icon name="down" />
                      </button>
                    )}
                    {(about || showNotes) && (
                      <div className="food-extra">
                        {about && <p className="food-context">{about}</p>}
                        {showNotes && <p className="food-note">{meal.notes}</p>}
                      </div>
                    )}
                  </div>
                  <span role="cell" className="food-portion">
                    {single ? single.portion : `${meal.items.length} items`}
                  </span>
                  <span role="cell" className="food-kcal">
                    <Estimate value={meal.total_kcal} unit={false} />
                  </span>
                  <RowMenu
                    label={name}
                    disabled={locked}
                    open={menuId === meal.id}
                    onToggle={() => setMenuId((id) => (id === meal.id ? null : meal.id))}
                    onClose={() => setMenuId(null)}
                    onEdit={() => onEdit(meal)}
                    onDelete={() => onDelete(meal)}
                  />
                </div>
                {open &&
                  meal.items.map((item, i) => (
                    <div role="row" className="food-row food-ingredient" key={i}>
                      <span role="cell" className="food-time" />
                      <span role="cell" className="food-main">
                        {item.food}
                      </span>
                      <span role="cell" className="food-portion">
                        {item.portion}
                      </span>
                      <span role="cell" className="food-kcal">
                        <span className="sr">Estimated </span>
                        {kcal(item.kcal)}
                        <span className="sr"> kilocalories</span>
                      </span>
                      <span role="cell" className="row-menu" />
                    </div>
                  ))}
                {open && meal.notes && (
                  <div role="row" className="food-row food-ingredient">
                    <span role="cell" className="food-time" />
                    <p role="cell" aria-colspan={4} className="food-main food-note">
                      {meal.notes}
                    </p>
                  </div>
                )}
              </Fragment>
            );
          })}
        </div>
      )}

      {data.has_more && (
        <button className="outline load-more" disabled={disabled} onClick={more}>
          Load more · {data.meals.length} of {mealCount(data)}
        </button>
      )}

      {adding ? (
        renderAdd()
      ) : (
        <button id="add" type="button" className="add-row" disabled={locked} onClick={() => onStartAdd("add")}>
          <Icon name="add" />
          Add food
        </button>
      )}
    </section>
  );
}
