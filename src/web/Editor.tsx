import { useEffect, useRef, useState } from "react";
import { mealSchema } from "../shared/validation.js";
import { instants, local, timestamp, type Entry, type Meal } from "../shared/meal.js";
import { description, focus, Modal, Notice, Review, type Client } from "./ui.js";

type Props = {
  db: Client;
  zone: string;
  date: string;
  online: boolean;
  entry: Entry | null;
  remove: boolean;
  cancel: () => void;
  finish: (message: string, entry?: Entry) => void;
};
const blank = { food: "", portion: "", kcal: "" };
export function Editor({ db, zone, date, online, entry, remove, cancel, finish }: Props) {
  const [base, setBase] = useState(entry);
  const original = local(base?.occurred_at ?? new Date().toISOString(), zone);
  const [day, setDay] = useState(entry ? original.date : date),
    [time, setTime] = useState(original.time);
  const [label, setLabel] = useState(entry?.label ?? ""),
    [notes, setNotes] = useState(entry?.notes ?? "");
  const [items, setItems] = useState(entry?.items.map((i) => ({ ...i, kcal: String(i.kcal) })) ?? [blank]);
  const [review, setReview] = useState<Meal>();
  const [stale, setStale] = useState<Entry>();
  const [dirty, setDirty] = useState(false),
    [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(""),
    [field, setField] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [choice, setChoice] = useState("");
  const unchanged = base && original.date === day && original.time === time;
  const options = unchanged ? [base!.occurred_at] : instants(day, time, zone);
  const title = discard
    ? "Discard changes?"
    : stale
      ? "Entry changed"
      : remove
        ? "Delete entry?"
        : review
          ? "Review meal"
          : entry
            ? "Edit meal"
            : "Add meal";
  function close() {
    if (busy) return;
    if (discard) {
      setDiscard(false);
      return;
    }
    if (dirty && !unknown) setDiscard(true);
    else cancel();
  }
  const back = useRef(close);
  back.current = close;
  useEffect(() => {
    // A browser Back while editing takes the same safe path as Escape.
    function handle() {
      history.pushState({ ...history.state, editing: true }, "");
      back.current();
    }
    function unload(e: BeforeUnloadEvent) {
      if (dirty || busy) {
        e.preventDefault();
        e.returnValue = true;
      }
    }
    window.addEventListener("popstate", handle);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("popstate", handle);
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty, busy]);
  function invalid(id: string, text: string) {
    setError(text);
    setField(id);
    focus(id);
  }
  function input(id: string) {
    return { id, "aria-invalid": id === field, "aria-describedby": id === field ? "correction" : undefined };
  }
  function validate() {
    if (!label.trim()) return invalid("label", "Enter a meal name.");
    if (!day || day.length !== 10) return invalid("day", "Choose a date.");
    if (!time || !options.length)
      return invalid("time", "This local time does not exist. Choose a valid time.");
    if (options.length > 1 && !options.includes(choice))
      return invalid("offset", "This time occurs twice. Choose a UTC offset.");
    for (const [i, item] of items.entries()) {
      if (!item.kcal.trim()) return invalid("kcal" + i, "Enter the supplied estimate in kcal.");
    }
    const result = mealSchema.safeParse({
      label,
      notes,
      occurred_at: options.length === 1 ? options[0] : choice,
      items: items.map((i) => ({ ...i, kcal: Number(i.kcal) })),
    });
    if (!result.success) {
      const path = result.error.issues[0]!.path;
      const name = path[0] === "items" ? String(path[2]) + String(path[1]) : String(path[0]);
      return invalid(
        name,
        name.startsWith("kcal")
          ? "Enter 0 to 100000 kcal with up to three decimals."
          : "Check this field. Use plain text without links, up to 200 characters or 2000 for notes.",
      );
    }
    setReview(result.data);
    setError("");
    setField("");
  }
  async function save() {
    if (!online || busy || unknown) return;
    setBusy(true);
    setError("");
    try {
      const response = base
        ? await db.rpc(
            remove ? "meal_delete" : "meal_update",
            remove
              ? { id: base.id, revision: base.revision }
              : { id: base.id, revision: base.revision, meal: review! },
          )
        : await db.rpc("meal_create", { meal: review! });
      if (response.error) {
        if (response.status === 409 && base) {
          const current = await db.rpc("meal_get", { id: base.id });
          if (!current.error) setStale(current.data);
          else if (current.status === 404) finish("Entry unavailable.");
          else setError("Entry unavailable. Refresh and review before trying again.");
        } else if (base && response.status === 404) finish("Entry unavailable.");
        else if (!response.status || response.status >= 500) throw Error();
        else setError("Change rejected. Review the details and try again.");
        return;
      }
      finish(
        remove ? "Entry deleted." : base ? "Changes saved." : "Meal saved.",
        remove ? undefined : (response.data as Entry),
      );
    } catch {
      setUnknown(true);
      setError("We couldn’t confirm this change. Close and refresh the history before trying again.");
    } finally {
      setBusy(false);
    }
  }
  function reload() {
    const latest = stale!;
    setBase(latest);
    setStale(undefined);
    setReview(undefined);
    setLabel(latest.label);
    setNotes(latest.notes ?? "");
    setItems(latest.items.map((i) => ({ ...i, kcal: String(i.kcal) })));
    const d = local(latest.occurred_at, zone);
    setDay(d.date);
    setTime(d.time);
    setChoice("");
    setDirty(false);
  }
  return (
    <Modal title={title} wide={!discard && (!remove || !!stale)} cancel={close} busy={busy}>
      {error && !discard && (
        <Notice kind="bad">
          <span id="correction">{error}</span>
        </Notice>
      )}
      {!online && <Notice kind="warn">Offline. Reconnect before saving.</Notice>}
      {discard ? (
        <>
          <p>Unsaved edits will be lost. The saved history won’t change.</p>
          <button className="outline" onClick={() => setDiscard(false)}>
            Keep editing
          </button>
          <button className="danger" onClick={cancel}>
            Discard changes
          </button>
        </>
      ) : stale ? (
        <>
          <p>
            Review the current entry before{" "}
            {remove ? "confirming deletion again." : "reapplying your changes manually."}
          </p>
          <div className="cols editor">
            <div className="card">
              <h3>Current entry</h3>
              <Review meal={stale} zone={zone} />
            </div>
            <div className="card">
              <h3>{remove ? "Previously reviewed" : "Your changes"}</h3>
              <Review meal={review ?? base!} zone={zone} />
            </div>
          </div>
          <button className="primary" onClick={reload}>
            Reload current entry
          </button>
          <button className="outline" onClick={close}>
            Cancel
          </button>
        </>
      ) : remove || review ? (
        <div className="flow stack">
          {remove && base ? (
            <>
              <h3>{description(base)}</h3>
              <p>{timestamp(base.occurred_at, zone)}</p>
              <p>This removes the entry from your history and updates daily and 7-day totals.</p>
            </>
          ) : (
            <Review meal={review!} zone={zone} />
          )}
          <button
            className="outline"
            disabled={busy}
            onClick={
              unknown
                ? cancel
                : remove
                  ? close
                  : () => {
                      setError("");
                      setReview(undefined);
                    }
            }
          >
            {unknown ? "Close" : remove ? "Cancel" : "Back to editing"}
          </button>
          {!unknown && (
            <button
              className={remove ? "danger" : "primary"}
              disabled={!online || busy}
              onClick={() => void save()}
            >
              {busy ? "Working…" : remove ? "Delete entry" : entry ? "Save changes" : "Save meal"}
            </button>
          )}
        </div>
      ) : (
        <form
          className="cols editor"
          noValidate
          onChange={() => {
            setDirty(true);
            setField("");
            setError("");
          }}
          onSubmit={(e) => {
            e.preventDefault();
            validate();
          }}
        >
          <div className="card">
            <label className="label">
              Meal name
              <input
                {...input("label")}
                required
                maxLength={200}
                value={label}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label className="label">
              Date
              <input
                {...input("day")}
                type="date"
                max="9999-12-31"
                required
                value={day}
                onChange={(e) => {
                  setDay(e.target.value);
                  setChoice("");
                }}
              />
            </label>
            <label className="label">
              Time
              <input
                {...input("time")}
                type="time"
                required
                value={time}
                onChange={(e) => {
                  setTime(e.target.value);
                  setChoice("");
                }}
              />
            </label>
            <small>{zone}</small>
            {options.length > 1 && (
              <label className="label">
                This time occurs twice
                <select {...input("offset")} value={choice} onChange={(e) => setChoice(e.target.value)}>
                  <option value="">Choose an offset</option>
                  {options.map((o) => (
                    <option key={o} value={o}>
                      UTC{o.slice(-6)}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="label">
              Notes (optional)
              <textarea
                {...input("notes")}
                maxLength={2000}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </label>
          </div>
          <div className="stack">
            {items.map((item, i) => (
              <fieldset className="card" key={i}>
                <div className="cap light">Item {i + 1}</div>
                {(["food", "portion", "kcal"] as const).map((key) => (
                  <label className="label" key={key}>
                    {{ food: "Food", portion: "Portion", kcal: "Supplied estimate (kcal)" }[key]}
                    <input
                      {...input(key + i)}
                      required
                      type={key === "kcal" ? "number" : "text"}
                      step="any"
                      maxLength={200}
                      value={item[key]}
                      onChange={(e) =>
                        setItems(items.map((v, j) => (j === i ? { ...v, [key]: e.target.value } : v)))
                      }
                    />
                  </label>
                ))}
                {items.length > 1 && (
                  <button
                    type="button"
                    className="dangerLink"
                    onClick={() => {
                      setDirty(true);
                      setItems(items.filter((_, j) => j !== i));
                    }}
                  >
                    Remove item {i + 1}
                  </button>
                )}
              </fieldset>
            ))}
            {items.length < 50 && (
              <button
                type="button"
                className="outline"
                onClick={() => {
                  setDirty(true);
                  setItems([...items, blank]);
                  focus("food" + items.length);
                }}
              >
                Add item
              </button>
            )}
            <small>Changing a portion never changes its estimate automatically.</small>
            <button className="primary">{entry ? "Review changes" : "Review meal"}</button>
            <button type="button" className="outline" onClick={close}>
              Cancel
            </button>
          </div>
        </form>
      )}
    </Modal>
  );
}
