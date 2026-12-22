import { useEffect, useRef, useState } from "react";
import type { Entry, Meal } from "../shared/meal.js";
import { blankFood, makeDraft, occurrences, prepare } from "./draft.js";
import { ConfirmButton, focus, Modal, Notice, pretty, Review, stamp, type Client } from "./ui.js";
import { Icon } from "./Icon.js";

type Props = {
  db: Client;
  zone: string;
  date: string;
  online: boolean;
  entry: Entry | null;
  remove: boolean;
  cancel: () => void;
  finish: (message: string, entry?: Entry, inspectDay?: string) => void;
};

export function Editor({ db, zone, date, online, entry, remove, cancel, finish }: Props) {
  const [base, setBase] = useState(entry);
  const [original, setOriginal] = useState(() => makeDraft(entry, date, zone));
  const [draft, setDraft] = useState(original);
  const [review, setReview] = useState<Meal>();
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [field, setField] = useState("");
  const [recovery, setRecovery] = useState<"unconfirmed" | "conflict">();
  const [latest, setLatest] = useState<Entry>();
  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const options = occurrences(draft, base, zone);
  const { day, time, choice, label, items, notes } = draft;

  function title() {
    if (discard) return "Discard changes?";
    if (latest) return recovery === "conflict" ? "This meal changed" : "Check the current meal";
    if (recovery === "conflict") return busy ? "Checking current meal…" : "Couldn’t load the current meal";
    if (recovery) return remove ? "Deletion unconfirmed" : "Save unconfirmed";
    if (remove) return "Delete meal?";
    if (review) return base ? "Review changes" : "Review meal";
    return base ? "Edit meal" : "Add meal";
  }

  function discardDraft() {
    if (recovery || base !== entry) finish("Changes canceled.");
    else cancel();
  }
  function close() {
    if (busy) return;
    if (discard) return setDiscard(false);
    if (dirty && recovery !== "unconfirmed") return setDiscard(true);
    if (recovery) {
      finish(
        recovery === "conflict"
          ? "Check the latest meal before making changes."
          : "Change unconfirmed. Check the journal before trying again.",
        undefined,
        base ? date : day,
      );
    } else discardDraft();
  }
  const back = useRef(close);
  back.current = close;
  useEffect(() => {
    // A browser Back while editing takes the same safe path as Escape.
    function handle() {
      history.pushState({ ...history.state, editing: true }, "");
      back.current();
    }
    function unload(event: BeforeUnloadEvent) {
      if (dirty || busy) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("popstate", handle);
    window.addEventListener("beforeunload", unload);
    return () => {
      window.removeEventListener("popstate", handle);
      window.removeEventListener("beforeunload", unload);
    };
  }, [dirty, busy]);

  function update(change: Partial<typeof draft>) {
    setDraft({ ...draft, ...change });
    setField("");
    setError("");
  }
  function input(id: string) {
    return { id, "aria-invalid": id === field, "aria-describedby": id === field ? "correction" : undefined };
  }
  function correction(id: string) {
    return (
      id === field && (
        <span role="alert" className="correction" id="correction">
          {error}
        </span>
      )
    );
  }
  function validate() {
    const meal = prepare(draft, options);
    if ("error" in meal) {
      setField(meal.field);
      setError(meal.error);
      focus(meal.field);
      return;
    }
    setReview(meal);
  }

  async function checkMeal() {
    if (!base) return;
    setBusy(true);
    const current = await db.rpc("meal_get", { id: base.id });
    if (!current.error) {
      setLatest(current.data);
      setError("");
    } else if (current.status === 404) {
      finish("This meal is no longer available.");
    } else {
      setError("Couldn’t load the current meal. Check your connection and try checking again.");
    }
    setBusy(false);
  }

  async function save() {
    if (!online || busy || recovery || discard || (!remove && !review)) return;
    setBusy(true);
    setError("");
    const result = base
      ? remove
        ? await db.rpc("meal_delete", { id: base.id, revision: base.revision })
        : await db.rpc("meal_update", { id: base.id, revision: base.revision, meal: review! })
      : await db.rpc("meal_create", { meal: review! });

    if (!result.error) {
      finish(
        remove ? "Meal deleted." : base ? "Changes saved." : "Meal saved.",
        "id" in result.data ? result.data : undefined,
      );
    } else if (base && result.status === 409) {
      setRecovery("conflict");
      await checkMeal();
    } else if (base && result.status === 404) {
      finish("This meal is no longer available.");
    } else if (!result.status || result.status >= 500) {
      // Browser writes have no durable receipt. Never put the submit button back on an ambiguous reply.
      setRecovery("unconfirmed");
      setError(
        base
          ? "We couldn’t confirm this change. Check the current meal before deciding what to do."
          : "We couldn’t confirm this save. Check the journal before adding the meal again.",
      );
    } else if (result.status === 429) {
      if (remove) setError("Meal not deleted. The app may be busy. Try again later.");
      else {
        const outcome = base ? "Changes not saved." : "Meal not saved.";
        const limit = base ? "edit" : "meal";
        setError(
          `${outcome} Your draft is still here. The app may be busy or out of storage, or you may have reached your ${limit} limit. Try again later.`,
        );
      }
    } else if (result.status === 413) {
      setError("This meal is too large. Go back and shorten the details.");
    } else setError("Change rejected. Review the details and try again.");
    setBusy(false);
  }

  function reload(entry: Entry) {
    const next = makeDraft(entry, date, zone);
    setBase(entry);
    setOriginal(next);
    setDraft(next);
    setLatest(undefined);
    setRecovery(undefined);
    setReview(undefined);
    setError("");
  }

  function actions() {
    if (discard)
      return (
        <>
          <button type="button" className="outline" data-first onClick={() => setDiscard(false)}>
            Keep editing
          </button>
          <ConfirmButton className="danger" onClick={discardDraft}>
            Discard changes
          </ConfirmButton>
        </>
      );
    if (latest)
      return (
        <>
          <button type="button" className="outline" onClick={close}>
            Cancel
          </button>
          <ConfirmButton className="primary" onClick={() => reload(latest)}>
            Review current entry
          </ConfirmButton>
        </>
      );
    if (recovery)
      return (
        <>
          <button type="button" className="outline" disabled={busy} onClick={close}>
            Close
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !online}
            onClick={base ? checkMeal : close}
          >
            {busy ? "Checking…" : base ? "Check meal" : "Check journal"}
          </button>
        </>
      );
    if (remove || review)
      return (
        <>
          <button
            type="button"
            className="outline"
            data-first={remove || undefined}
            disabled={busy}
            onClick={
              remove
                ? close
                : () => {
                    setError("");
                    setReview(undefined);
                  }
            }
          >
            {remove ? "Cancel" : "Back to edit"}
          </button>
          <ConfirmButton className={remove ? "danger" : "primary"} disabled={!online || busy} onClick={save}>
            {busy
              ? remove
                ? "Deleting…"
                : "Saving…"
              : remove
                ? "Delete meal"
                : base
                  ? "Save changes"
                  : "Save meal"}
          </ConfirmButton>
        </>
      );
    return (
      <>
        <button type="button" className="outline" onClick={close}>
          Cancel
        </button>
        <ConfirmButton form="meal-form" className="primary">
          {base ? "Review changes" : "Review meal"}
        </ConfirmButton>
      </>
    );
  }

  return (
    <Modal
      title={title()}
      wide={!discard && (!remove || !!latest)}
      cancel={close}
      busy={busy}
      actions={actions()}
    >
      {error && !field && !discard && <Notice kind="bad">{error}</Notice>}
      {!online && <Notice kind="warn">Changes are paused. Reconnect and refresh before saving.</Notice>}
      {discard ? (
        <p>Your unsaved changes will be lost.</p>
      ) : latest ? (
        <>
          <p>
            {remove
              ? "Review the latest entry before deleting."
              : "Compare both versions. Review the current entry and reapply any changes you want to keep."}
          </p>
          <div className="compare">
            <div>
              <strong>Current entry</strong>
              <Review meal={latest} zone={zone} />
            </div>
            <div>
              <strong>{remove ? "Previously reviewed" : "Your changes"}</strong>
              <Review meal={review ?? base!} zone={zone} />
            </div>
          </div>
        </>
      ) : remove && base ? (
        <>
          <div className="stack tight">
            <h3>{base.label}</h3>
            <p>{stamp(base.occurred_at, zone, true)}</p>
          </div>
          <p>
            This removes the meal from your journal and updates daily and 7-day totals. You can’t undo this.
          </p>
        </>
      ) : review ? (
        <>
          {base && day !== original.day && (
            <Notice>
              This meal moves from {pretty(original.day)} to {pretty(day)}. Both totals will update.
            </Notice>
          )}
          <Review meal={review} zone={zone} />
        </>
      ) : (
        <form
          id="meal-form"
          className="stack"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            validate();
          }}
        >
          <label>
            Meal name
            <input
              {...input("label")}
              required
              value={label}
              onChange={(e) => update({ label: e.target.value })}
            />
            {correction("label")}
          </label>
          <div className="stack tight">
            <div className="fields">
              <label>
                Date
                <input
                  {...input("day")}
                  type="date"
                  max="9999-12-31"
                  required
                  value={day}
                  onChange={(e) => update({ day: e.target.value, choice: "" })}
                />
                {correction("day")}
              </label>
              <label>
                Time
                <input
                  {...input("time")}
                  type="time"
                  required
                  value={time}
                  onChange={(e) => update({ time: e.target.value, choice: "" })}
                />
                {correction("time")}
              </label>
            </div>
            <p className="small">{zone}</p>
            {options.length > 1 && (
              <label>
                This time occurs twice. Choose one.
                <select
                  {...input("offset")}
                  required
                  value={choice}
                  onChange={(e) => update({ choice: e.target.value })}
                >
                  <option value="">Choose an offset</option>
                  {options.map((o, i) => (
                    <option key={o} value={o}>
                      {i ? "Second" : "First"} · UTC{o.slice(-6)}
                    </option>
                  ))}
                </select>
                {correction("offset")}
              </label>
            )}
          </div>
          <fieldset>
            <legend>Foods</legend>
            <p className="small">Enter each estimate in kcal. Changing a portion keeps its kcal unchanged.</p>
            {items.map((item, i) => (
              <div className="ingredient" key={i}>
                {(["food", "portion", "kcal"] as const).map((key) => (
                  <label key={key}>
                    {{ food: `Food ${i + 1}`, portion: "Portion", kcal: "Est. kcal" }[key]}
                    <input
                      {...input(key + i)}
                      aria-label={
                        key === "food"
                          ? undefined
                          : `${key === "portion" ? "Portion" : "Est. kcal"} for food ${i + 1}`
                      }
                      required
                      inputMode={key === "kcal" ? "decimal" : undefined}
                      value={item[key]}
                      onChange={(e) =>
                        update({
                          items: items.map((v, j) => (j === i ? { ...v, [key]: e.target.value } : v)),
                        })
                      }
                    />
                    {correction(key + i)}
                  </label>
                ))}
                <button
                  type="button"
                  className="icon danger-ink"
                  aria-label={`Remove food ${i + 1}`}
                  disabled={items.length === 1}
                  onClick={() => {
                    update({ items: items.filter((_, j) => j !== i) });
                    focus("food" + Math.min(i, items.length - 2));
                  }}
                >
                  <Icon name="delete" />
                </button>
              </div>
            ))}
            <div>
              <button
                type="button"
                className="soft"
                disabled={items.length >= 50}
                onClick={() => {
                  update({ items: [...items, blankFood] });
                  focus("food" + items.length);
                }}
              >
                <Icon name="add" />
                Add food
              </button>
            </div>
          </fieldset>
          <label>
            Notes (optional)
            <textarea
              {...input("notes")}
              rows={2}
              value={notes}
              onChange={(e) => update({ notes: e.target.value })}
            />
            {correction("notes")}
          </label>
          <p className="small">Use plain text. Leave out links and images.</p>
        </form>
      )}
    </Modal>
  );
}
