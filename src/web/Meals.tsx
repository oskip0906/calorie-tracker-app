import { useEffect, useRef, useState, type ReactNode } from "react";
import { local, type Period, type Entry } from "../shared/meal.js";
import { mealCount, shift } from "./history.js";
import { Icon } from "./Icon.js";
import { Estimate, kcal, pretty } from "./ui.js";

const short = (day: string) => pretty(day, { month: "short", day: "numeric" });
const dateOnly = { weekday: "short", month: "short", day: "numeric" } as const;

function formatDayLabel(day: string, current?: string) {
  const yearDiff = current && day.slice(0, 4) !== current.slice(0, 4);
  const formatted = pretty(
    day,
    yearDiff
      ? { weekday: "short", month: "short", day: "numeric", year: "numeric" }
      : { weekday: "short", month: "short", day: "numeric" },
  );
  if (current && day === current) return `Today · ${formatted}`;
  if (current && day === shift(current, -1)) return `Yesterday · ${formatted}`;
  return formatted;
}

function formatWeekLabel(day: string, current?: string) {
  const start = shift(day, -6);
  const showYear = !current || day.slice(0, 4) !== current.slice(0, 4) || start.slice(0, 4) !== day.slice(0, 4);
  const first = start.slice(0, 4) === day.slice(0, 4) ? short(start) : pretty(start, { month: "short", day: "numeric", year: "numeric" });
  const end = showYear ? pretty(day, { month: "short", day: "numeric", year: "numeric" }) : short(day);
  return `${first} – ${end}`;
}

export function DateControls({
  day,
  current,
  week,
  select,
  refresh,
  disabled,
}: {
  day: string;
  current?: string;
  week: boolean;
  select: (day: string) => void;
  refresh: () => void;
  disabled: boolean;
}) {
  const step = week ? 7 : 1;
  const unit = week ? "week" : "day";
  const label = week ? formatWeekLabel(day, current) : formatDayLabel(day, current);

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
        <div className="date-picker-wrap">
          <span className="date-display" aria-hidden="true">
            <Icon name="calendar" />
            <span>{label}</span>
          </span>
          <input
            className="pick-input"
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
        </div>
        <button
          className="icon"
          aria-label={"Next " + unit}
          disabled={day > shift("9999-12-31", -step)}
          onClick={() => select(shift(day, step))}
        >
          <Icon name="next" />
        </button>
      </div>
      {current && day !== current && (
        <button className="soft compact-btn" onClick={() => select(current)}>
          Today
        </button>
      )}
      <button
        className="icon refresh-btn"
        disabled={disabled}
        onClick={refresh}
        aria-label={week ? "Refresh history" : "Refresh journal"}
        title={week ? "Refresh history" : "Refresh journal"}
      >
        <Icon name="refresh" />
      </button>
    </div>
  );
}

export function Summary({
  data,
  day,
  week,
  goalKcal,
  children,
}: {
  children?: ReactNode;
  data: Period;
  day: string;
  week: boolean;
  goalKcal?: number | null | undefined;
}) {
  const exactTotal =
    data.total_kcal !== null &&
    goalKcal &&
    data.total_kcal < goalKcal &&
    Math.round(data.total_kcal) >= goalKcal
      ? data.total_kcal.toLocaleString("en-US", { maximumFractionDigits: 3 })
      : null;
  const total = data.total_kcal === null ? null : (exactTotal ?? kcal(data.total_kcal));
  const count = mealCount(data);
  const start = shift(day, -6);
  const first = start.slice(0, 4) === day.slice(0, 4) ? short(start) : pretty(start);
  const activeDays = data.days.filter((d) => d.total_kcal !== null).length;
  const dailyAvg = week && data.total_kcal !== null && activeDays > 0 ? kcal(data.total_kcal / activeDays) : null;

  return (
    <section
      className={children ? "strip" : week ? "strip strip-week" : "strip single"}
      aria-label={week ? "7-day total" : "Daily total"}
    >
      <div className="summary">
        {total === null ? (
          <strong className="sum-empty">0 kcal</strong>
        ) : (
          <div className="metric">
            <strong className={total.length > 5 ? "sum compact" : "sum"}>{total}</strong>
            <span className="unit">kcal</span>
          </div>
        )}
        <p className="detail">
          {week ? (
            <>
              {first} – {pretty(day, { month: "short", day: "numeric", year: "numeric" })}
              {count > 0 && ` · ${count} ${count === 1 ? "item" : "items"}`}
            </>
          ) : count > 0 ? (
            `${count} ${count === 1 ? "item" : "items"}`
          ) : (
            "No foods logged"
          )}
        </p>
      </div>
      {week && (
        <div className="week-stats">
          <div className="week-stat">
            <span className="stat-label">Daily avg</span>
            <strong>{dailyAvg ? `${dailyAvg} kcal` : "—"}</strong>
          </div>
          <div className="week-stat">
            <span className="stat-label">Days logged</span>
            <strong>{activeDays} / 7</strong>
          </div>
        </div>
      )}
      {children}
    </section>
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
  return (
    <div className="table-wrap">
      <table className="history-table">
        <caption className="sr">Daily estimates</caption>
        <thead>
          <tr>
            <th scope="col">Date</th>
            <th scope="col">Items</th>
            <th className="track" aria-hidden="true" />
            <th scope="col">kcal</th>
          </tr>
        </thead>
        <tbody>
          {data.days.map(({ day, count, total_kcal }) => {
            const isToday = current === day;
            const pct = total_kcal !== null && total_kcal > 0 ? (total_kcal / peak) * 100 : 0;
            return (
              <tr
                key={day}
                className={
                  total_kcal === null
                    ? isToday
                      ? "no-entries is-today"
                      : "no-entries"
                    : isToday
                      ? "is-today"
                      : undefined
                }
              >
                <th scope="row">
                  <button
                    id={"day-" + day}
                    className="day-link"
                    onClick={() => open(day)}
                    aria-label={"Open " + pretty(day)}
                  >
                    <span>{pretty(day, dateOnly)}</span>
                    {isToday && <span className="today-dot">Today</span>}
                    <Icon name="next" />
                  </button>
                </th>
                <td className="col-count">{count || "—"}</td>
                <td className="track" aria-hidden="true">
                  {pct > 0 && (
                    <svg aria-hidden="true">
                      <rect width={pct + "%"} height="6" />
                    </svg>
                  )}
                </td>
                <td className="col-kcal">
                  {total_kcal === null ? (
                    <>
                      —<span className="sr"> No entries</span>
                    </>
                  ) : total_kcal > 0 && total_kcal < 0.5 ? (
                    "<1"
                  ) : (
                    kcal(total_kcal)
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

function RowMenu({
  label,
  disabled,
  open,
  onToggle,
  onClose,
  onEdit,
  onDelete,
}: {
  label: string;
  disabled: boolean;
  open: boolean;
  onToggle: () => void;
  onClose: () => void;
  onEdit: () => void;
  onDelete: () => void;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [up, setUp] = useState(false);

  useEffect(() => {
    if (!open) return;
    const rect = wrapRef.current?.getBoundingClientRect();
    setUp(!!rect && window.innerHeight - rect.bottom < 120);
    function onPointerDown(event: MouseEvent) {
      if (!wrapRef.current?.contains(event.target as Node)) onClose();
    }
    function onKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    }
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, onClose]);

  return (
    <div className="row-menu" ref={wrapRef}>
      <button
        type="button"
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
        <div className={up ? "menu-popover menu-up" : "menu-popover"} role="menu">
          <button
            type="button"
            role="menuitem"
            aria-label={"Edit " + label}
            onClick={() => {
              onClose();
              onEdit();
            }}
          >
            <Icon name="edit" />
            <span>Edit</span>
          </button>
          <button
            type="button"
            role="menuitem"
            className="danger-ink"
            aria-label={"Delete " + label}
            onClick={() => {
              onClose();
              onDelete();
            }}
          >
            <Icon name="delete" />
            <span>Delete</span>
          </button>
        </div>
      )}
    </div>
  );
}

type MealListProps = {
  data: Period;
  disabled: boolean;
  expanded: string[];
  toggle: (id: string, open: boolean) => void;
  editingId: string | null;
  deletingId: string | null;
  adding: boolean;
  onStartAdd: () => void;
  onEdit: (entry: Entry) => void;
  onDelete: (entry: Entry) => void;
  renderEdit: (entry: Entry) => ReactNode;
  renderDelete: (entry: Entry) => ReactNode;
  renderAdd: () => ReactNode;
  more: () => void;
};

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
  const busyMode = adding || !!editingId || !!deletingId;

  return (
    <section className="meal-list" aria-label="Food log">
      <h2 id="meals" tabIndex={-1} className="sr">
        Foods
      </h2>

      {data.meals.length > 0 && (
        <div className="food-ledger-head" aria-hidden="true">
          <span>Time</span>
          <span>Food</span>
          <span>Portion</span>
          <span className="align-right">kcal</span>
          <span />
        </div>
      )}

      {!data.meals.length && !adding && (
        <div className="empty-state">
          <p className="muted">Nothing logged for this day yet.</p>
        </div>
      )}

      <div className="food-rows">
        {data.meals.map((meal) => {
          if (editingId === meal.id) {
            return (
              <div className="food-slot" key={meal.id} id={"meal-" + meal.id}>
                {renderEdit(meal)}
              </div>
            );
          }
          if (deletingId === meal.id) {
            return (
              <div className="food-slot" key={meal.id} id={"meal-" + meal.id}>
                {renderDelete(meal)}
              </div>
            );
          }

          const { time } = local(meal.occurred_at, data.timezone);
          const single = meal.items.length === 1 ? meal.items[0]! : null;
          const open = expanded.includes(meal.id);

          if (single) {
            const showContext =
              meal.label.trim().toLowerCase() !== single.food.trim().toLowerCase();
            return (
              <div className="food-row" key={meal.id} id={"meal-" + meal.id} tabIndex={-1}>
                <time className="time" dateTime={meal.occurred_at}>
                  {time}
                </time>
                <div className="food-main">
                  <div className="food-name-line">
                    <span className="food-name">{single.food}</span>
                    {showContext && <span className="food-context">{meal.label}</span>}
                  </div>
                  {meal.notes && <p className="food-note">{meal.notes}</p>}
                </div>
                <span className="food-portion">{single.portion}</span>
                <span className="food-kcal">
                  <Estimate value={meal.total_kcal} />
                </span>
                <RowMenu
                  label={single.food}
                  disabled={disabled || busyMode}
                  open={menuId === meal.id}
                  onToggle={() => setMenuId((curr) => (curr === meal.id ? null : meal.id))}
                  onClose={() => setMenuId(null)}
                  onEdit={() => onEdit(meal)}
                  onDelete={() => onDelete(meal)}
                />
              </div>
            );
          }

          return (
            <div className={open ? "food-group is-open" : "food-group"} key={meal.id}>
              <div className="food-row food-group-head">
                <time className="time" dateTime={meal.occurred_at}>
                  {time}
                </time>
                <button
                  type="button"
                  id={"meal-" + meal.id}
                  className="food-group-toggle"
                  aria-expanded={open}
                  onClick={() => toggle(meal.id, !open)}
                >
                  <span className="food-name">{meal.label}</span>
                  <Icon name="down" />
                </button>
                <span className="food-portion">{meal.items.length} items</span>
                <span className="food-kcal">
                  <Estimate value={meal.total_kcal} />
                </span>
                <RowMenu
                  label={meal.label}
                  disabled={disabled || busyMode}
                  open={menuId === meal.id}
                  onToggle={() => setMenuId((curr) => (curr === meal.id ? null : meal.id))}
                  onClose={() => setMenuId(null)}
                  onEdit={() => onEdit(meal)}
                  onDelete={() => onDelete(meal)}
                />
              </div>
              {open && (
                <div className="food-sublist">
                  {meal.items.map((item, i) => (
                    <div className="food-subrow" key={i}>
                      <span className="sub-food">{item.food}</span>
                      <span className="sub-portion">{item.portion}</span>
                      <span className="sub-kcal">
                        <span className="sr">Estimated </span>
                        {kcal(item.kcal)} <small>kcal</small>
                      </span>
                    </div>
                  ))}
                  {meal.notes && <p className="food-note sub-note">{meal.notes}</p>}
                </div>
              )}
            </div>
          );
        })}
      </div>

      {data.has_more && (
        <div className="load-more-row">
          <button className="outline" disabled={disabled} onClick={more}>
            Load more · {data.meals.length} of {mealCount(data)}
          </button>
        </div>
      )}

      <div className="add-food-area">
        {adding ? (
          renderAdd()
        ) : (
          <button
            id="add"
            type="button"
            className="add-food-trigger"
            disabled={disabled || !!editingId || !!deletingId}
            onClick={onStartAdd}
          >
            <Icon name="add" />
            <span>Add food</span>
          </button>
        )}
      </div>
    </section>
  );
}
