import { useEffect, useRef, useState } from "react";
import type { Entry } from "../shared/meal.js";
import { blankFood, makeDraft, occurrences, prepare } from "./draft.js";
import { Icon } from "./Icon.js";
import { ConfirmButton, focus, kcal, Notice, pretty, Review, stamp, type Client } from "./ui.js";

type FormProps = {
  db: Client;
  zone: string;
  date: string;
  online: boolean;
  entry: Entry | null;
  cancel: () => void;
  finish: (message: string, entry?: Entry, inspectDay?: string) => void;
};

export function FoodForm({ db, zone, date, online, entry, cancel, finish }: FormProps) {
  const [base, setBase] = useState(entry);
  const [original, setOriginal] = useState(() => makeDraft(entry, date, zone));
  const [draft, setDraft] = useState(original);
  const [showMore, setShowMore] = useState(() => !!entry?.notes || (!!entry && original.day !== date));
  const [discard, setDiscard] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [field, setField] = useState("");
  const [recovery, setRecovery] = useState<"unconfirmed" | "conflict">();
  const [latest, setLatest] = useState<Entry>();

  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const options = occurrences(draft, base, zone);
  const { day, time, choice, label, items, notes, grouped } = draft;
  const isGrouped = grouped || items.length > 1;
  const formId = base ? `food-form-${base.id}` : "food-form-new";
  const formRef = useRef<HTMLFormElement>(null);
  const foodInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    foodInputRef.current?.focus();
    formRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    function unload(event: BeforeUnloadEvent) {
      if (dirty || busy) {
        event.preventDefault();
        event.returnValue = true;
      }
    }
    window.addEventListener("beforeunload", unload);
    return () => window.removeEventListener("beforeunload", unload);
  }, [dirty, busy]);

  const parsedKcals = items
    .map((item) => (/^(?:\d+|\d*\.\d{1,3})$/.test(item.kcal.trim()) ? Number(item.kcal) : NaN))
    .filter((value) => Number.isFinite(value));
  const liveTotal = parsedKcals.length ? parsedKcals.reduce((sum, value) => sum + value, 0) : null;

  function update(change: Partial<typeof draft>) {
    setDraft((prev) => ({ ...prev, ...change }));
    setField("");
    setError("");
  }

  function fieldProps(id: string) {
    return {
      id,
      "aria-invalid": id === field,
      "aria-describedby": id === field ? "food-correction" : undefined,
    };
  }

  function correction(id: string) {
    return (
      id === field && (
        <span role="alert" className="correction" id="food-correction">
          {error}
        </span>
      )
    );
  }

  function discardDraft() {
    if (recovery || base !== entry) finish("Changes canceled.");
    else cancel();
  }

  function requestClose() {
    if (busy) return;
    if (discard) return setDiscard(false);
    if (dirty && recovery !== "unconfirmed") return setDiscard(true);
    if (recovery) {
      finish(
        recovery === "conflict"
          ? "Check the latest entry before making changes."
          : "Change unconfirmed. Check the journal before trying again.",
        undefined,
        base ? date : day,
      );
    } else {
      discardDraft();
    }
  }

  async function checkEntry() {
    if (!base) return;
    setBusy(true);
    const current = await db.rpc("meal_get", { id: base.id });
    if (!current.error) {
      setLatest(current.data);
      setError("");
    } else if (current.status === 404) {
      finish("This entry is no longer available.");
    } else {
      setError("Couldn’t load the current entry. Check your connection and try again.");
    }
    setBusy(false);
  }

  function reload(fresh: Entry) {
    const next = makeDraft(fresh, date, zone);
    setBase(fresh);
    setOriginal(next);
    setDraft(next);
    setLatest(undefined);
    setRecovery(undefined);
    setError("");
    setField("");
  }

  async function submit() {
    if (!online || busy || recovery || discard) return;
    const meal = prepare(draft, options);
    if ("error" in meal) {
      if ((meal.field === "day" || meal.field === "notes") && !showMore) setShowMore(true);
      setField(meal.field);
      setError(meal.error);
      focus(meal.field);
      return;
    }

    setBusy(true);
    setError("");
    const result = base
      ? await db.rpc("meal_update", { id: base.id, revision: base.revision, meal })
      : await db.rpc("meal_create", { meal });

    if (!result.error) {
      finish(base ? "Changes saved." : "Food added.", result.data);
      return;
    }

    if (base && result.status === 409) {
      setRecovery("conflict");
      await checkEntry();
    } else if (base && result.status === 404) {
      finish("This entry is no longer available.");
    } else if (!result.status || result.status >= 500) {
      // Browser writes have no durable receipt. Never re-enable submit on an ambiguous reply.
      setRecovery("unconfirmed");
      setError(
        base
          ? "We couldn’t confirm this change. Check the current entry before deciding what to do."
          : "We couldn’t confirm this save. Check the journal before adding it again.",
      );
    } else if (result.status === 429) {
      const outcome = base ? "Changes not saved." : "Food not saved.";
      const limit = base ? "edit" : "entry";
      setError(
        `${outcome} Your draft is still here. The app may be busy or out of storage, or you may have reached your ${limit} limit. Try again later.`,
      );
    } else if (result.status === 413) {
      setError("This entry is too large. Shorten the details and try again.");
    } else {
      setError("Change rejected. Review the details and try again.");
    }
    setBusy(false);
  }

  if (discard) {
    return (
      <div
        className="food-composer food-confirm-bar"
        role="region"
        aria-label="Discard changes"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            setDiscard(false);
          }
        }}
      >
        <p className="confirm-text">
          <strong>Discard changes?</strong>
          <span className="small">Your unsaved edits will be lost.</span>
        </p>
        <div className="inline-actions">
          <button type="button" className="outline" autoFocus onClick={() => setDiscard(false)}>
            Keep editing
          </button>
          <ConfirmButton className="danger" onClick={discardDraft}>
            Discard
          </ConfirmButton>
        </div>
      </div>
    );
  }

  if (latest) {
    return (
      <div className="food-composer stack" role="region" aria-label="Entry changed">
        <div className="between">
          <strong>{recovery === "conflict" ? "This entry changed elsewhere" : "Current saved entry"}</strong>
          <div className="inline-actions">
            <button type="button" className="outline" onClick={requestClose}>
              Cancel
            </button>
            <ConfirmButton className="primary" onClick={() => reload(latest)}>
              Load latest
            </ConfirmButton>
          </div>
        </div>
        <p className="small">Review the latest version, then load it to reapply any changes.</p>
        <div className="compare">
          <div>
            <strong>Latest saved</strong>
            <Review meal={latest} zone={zone} />
          </div>
          {base && (
            <div>
              <strong>Previous version</strong>
              <Review meal={base} zone={zone} />
            </div>
          )}
        </div>
      </div>
    );
  }

  if (recovery) {
    return (
      <div className="food-composer stack" role="region" aria-label="Save unconfirmed">
        {error && <Notice kind="bad">{error}</Notice>}
        <div className="inline-actions">
          <button type="button" className="outline" disabled={busy} onClick={requestClose}>
            Close
          </button>
          <button
            type="button"
            className="primary"
            disabled={busy || !online}
            onClick={base ? checkEntry : requestClose}
          >
            {busy ? "Checking…" : base ? "Check entry" : "Check journal"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <form
      ref={formRef}
      id={formId}
      className={base ? "food-composer food-composer-edit" : "food-composer"}
      noValidate
      onKeyDown={(e) => {
        if (e.key === "Escape") {
          e.preventDefault();
          requestClose();
        }
      }}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      {error && !field && <Notice kind="bad">{error}</Notice>}
      {!online && <Notice kind="warn">You’re offline. Reconnect to save.</Notice>}

      {!isGrouped ? (
        <div className="composer-grid">
          <label className="composer-time">
            <span className="sr">Time</span>
            <input
              {...fieldProps("time")}
              type="time"
              aria-label="Time"
              required
              value={time}
              onChange={(e) => update({ time: e.target.value, choice: "" })}
            />
            {correction("time")}
          </label>
          <label className="composer-food">
            <span className="sr">Food</span>
            <input
              {...fieldProps("food0")}
              ref={foodInputRef}
              type="text"
              placeholder="Food (e.g. Greek yogurt)"
              aria-label="Food"
              required
              value={items[0]?.food ?? ""}
              onChange={(e) =>
                update({
                  items: [{ ...(items[0] ?? blankFood), food: e.target.value }],
                })
              }
            />
            {correction("food0")}
          </label>
          <label className="composer-portion">
            <span className="sr">Portion</span>
            <input
              {...fieldProps("portion0")}
              type="text"
              placeholder="Portion (e.g. 1 cup)"
              aria-label="Portion"
              value={items[0]?.portion ?? ""}
              onChange={(e) =>
                update({
                  items: [{ ...(items[0] ?? blankFood), portion: e.target.value }],
                })
              }
            />
            {correction("portion0")}
          </label>
          <label className="composer-kcal">
            <span className="sr">Calories (kcal)</span>
            <div className="kcal-input-wrap">
              <input
                {...fieldProps("kcal0")}
                inputMode="decimal"
                placeholder="0"
                aria-label="Calories (kcal)"
                required
                value={items[0]?.kcal ?? ""}
                onChange={(e) =>
                  update({
                    items: [{ ...(items[0] ?? blankFood), kcal: e.target.value }],
                  })
                }
              />
              <span className="input-suffix" aria-hidden="true">
                kcal
              </span>
            </div>
            {correction("kcal0")}
          </label>
          <div className="composer-submit">
            <button type="button" className="outline" disabled={busy} onClick={requestClose}>
              Cancel
            </button>
            <button
              type="submit"
              className="primary"
              disabled={!online || busy || (!!base && !dirty)}
            >
              {busy ? "Saving…" : base ? "Save" : "Add"}
            </button>
          </div>
        </div>
      ) : (
        <div className="stack">
          <div className="grouped-head">
            <label>
              Entry name
              <input
                {...fieldProps("label")}
                ref={foodInputRef}
                required
                value={label}
                onChange={(e) => update({ label: e.target.value })}
              />
              {correction("label")}
            </label>
            <label>
              Time
              <input
                {...fieldProps("time")}
                type="time"
                required
                value={time}
                onChange={(e) => update({ time: e.target.value, choice: "" })}
              />
              {correction("time")}
            </label>
          </div>
          <fieldset className="grouped-items">
            <div className="between">
              <legend>Items</legend>
              {liveTotal !== null && <span className="small">≈{kcal(liveTotal)} kcal</span>}
            </div>
            {items.map((item, i) => (
              <div className={items.length > 1 ? "ingredient" : "ingredient single-food"} key={i}>
                {(["food", "portion", "kcal"] as const).map((key) => (
                  <label key={key}>
                    {{ food: `Food ${i + 1}`, portion: "Portion", kcal: "kcal" }[key]}
                    <input
                      {...fieldProps(key + i)}
                      aria-label={
                        key === "food"
                          ? undefined
                          : `${key === "portion" ? "Portion" : "Est. kcal"} for food ${i + 1}`
                      }
                      required={key !== "portion"}
                      placeholder={key === "portion" ? "1 serving" : undefined}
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
                {items.length > 1 && (
                  <button
                    type="button"
                    className="icon danger-ink"
                    aria-label={`Remove food ${i + 1}`}
                    onClick={() => {
                      update({ items: items.filter((_, j) => j !== i) });
                      focus("food" + Math.min(i, items.length - 2));
                    }}
                  >
                    <Icon name="delete" />
                  </button>
                )}
              </div>
            ))}
            <div className="between">
              <button
                type="button"
                className="soft compact-btn"
                disabled={items.length >= 50}
                onClick={() => {
                  update({ items: [...items, { ...blankFood }] });
                  focus("food" + items.length);
                }}
              >
                <Icon name="add" />
                Add item
              </button>
              <div className="inline-actions">
                <button type="button" className="outline" disabled={busy} onClick={requestClose}>
                  Cancel
                </button>
                <button type="submit" className="primary" disabled={!online || busy || (!!base && !dirty)}>
                  {busy ? "Saving…" : "Save"}
                </button>
              </div>
            </div>
          </fieldset>
        </div>
      )}

      {options.length > 1 && (
        <div className="composer-extra">
          <label>
            This time occurs twice ({zone}). Choose one.
            <select
              {...fieldProps("offset")}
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
        </div>
      )}

      <div className="composer-meta">
        <button
          type="button"
          className="meta-toggle"
          aria-expanded={showMore}
          onClick={() => setShowMore((v) => !v)}
        >
          <Icon name="notes" />
          <span>{showMore ? "Hide notes & date" : "Notes & date"}</span>
          {!showMore && day !== date && <span className="meta-badge">{pretty(day, { month: "short", day: "numeric" })}</span>}
          {!showMore && notes.trim() && <span className="meta-badge">Note</span>}
        </button>
        {base && day !== original.day && (
          <span className="small">
            Moves to {pretty(day, { month: "short", day: "numeric" })}
          </span>
        )}
      </div>

      {showMore && (
        <div className="composer-extra composer-extra-grid">
          <label>
            Date <span className="small">({zone})</span>
            <input
              {...fieldProps("day")}
              type="date"
              max="9999-12-31"
              required
              value={day}
              onChange={(e) => update({ day: e.target.value, choice: "" })}
            />
            {correction("day")}
          </label>
          <label>
            Notes (optional)
            <input
              {...fieldProps("notes")}
              type="text"
              placeholder="Add an optional note"
              value={notes}
              onChange={(e) => update({ notes: e.target.value })}
            />
            {correction("notes")}
          </label>
        </div>
      )}
    </form>
  );
}

type DeleteProps = {
  db: Client;
  zone: string;
  online: boolean;
  entry: Entry;
  cancel: () => void;
  finish: (message: string, entry?: Entry, inspectDay?: string) => void;
};

export function FoodDelete({ db, zone, online, entry, cancel, finish }: DeleteProps) {
  const [base, setBase] = useState(entry);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<"unconfirmed" | "conflict">();
  const [latest, setLatest] = useState<Entry>();

  const title = base.items.length === 1 ? base.items[0]!.food : base.label;

  async function checkEntry() {
    setBusy(true);
    const current = await db.rpc("meal_get", { id: base.id });
    if (!current.error) {
      setLatest(current.data);
      setError("");
    } else if (current.status === 404) {
      finish("This entry is no longer available.");
    } else {
      setError("Couldn’t load the current entry. Check your connection and try again.");
    }
    setBusy(false);
  }

  async function remove() {
    if (!online || busy || recovery) return;
    setBusy(true);
    setError("");
    const result = await db.rpc("meal_delete", { id: base.id, revision: base.revision });
    if (!result.error) {
      finish("Food deleted.");
      return;
    }
    if (result.status === 409) {
      setRecovery("conflict");
      await checkEntry();
    } else if (result.status === 404) {
      finish("This entry is no longer available.");
    } else if (!result.status || result.status >= 500) {
      setRecovery("unconfirmed");
      setError("We couldn’t confirm this deletion. Check the journal before trying again.");
    } else if (result.status === 429) {
      setError("Food not deleted. The app may be busy. Try again later.");
    } else {
      setError("Deletion rejected. Try again.");
    }
    setBusy(false);
  }

  if (latest) {
    return (
      <div className="food-composer stack" role="region" aria-label="Entry changed before deletion">
        <strong>This entry changed before deletion</strong>
        <p className="small">Review the latest entry before deciding whether to delete it.</p>
        <Review meal={latest} zone={zone} />
        <div className="inline-actions">
          <button type="button" className="outline" onClick={cancel}>
            Cancel
          </button>
          <ConfirmButton
            className="primary"
            onClick={() => {
              setBase(latest);
              setLatest(undefined);
              setRecovery(undefined);
              setError("");
            }}
          >
            Review latest
          </ConfirmButton>
        </div>
      </div>
    );
  }

  if (recovery) {
    return (
      <div className="food-composer stack" role="region" aria-label="Deletion unconfirmed">
        {error && <Notice kind="bad">{error}</Notice>}
        <div className="inline-actions">
          <button type="button" className="outline" disabled={busy} onClick={() => finish("Check the journal before trying again.")}>
            Close
          </button>
          <button type="button" className="primary" disabled={busy || !online} onClick={checkEntry}>
            {busy ? "Checking…" : "Check entry"}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="food-composer food-confirm-bar"
      role="region"
      aria-label={`Delete ${title}`}
      onKeyDown={(e) => {
        if (e.key === "Escape" && !busy) {
          e.preventDefault();
          cancel();
        }
      }}
    >
      <div className="stack tight">
        <p className="confirm-text">
          <strong>Delete “{title}”?</strong>
          <span className="small">
            {stamp(base.occurred_at, zone)} · Can’t be undone.
          </span>
        </p>
        {error && <Notice kind="bad">{error}</Notice>}
        {!online && <Notice kind="warn">Reconnect to delete this entry.</Notice>}
      </div>
      <div className="inline-actions">
        <button type="button" className="outline" autoFocus disabled={busy} onClick={cancel}>
          Cancel
        </button>
        <ConfirmButton className="danger" disabled={!online || busy} onClick={remove}>
          {busy ? "Deleting…" : "Delete"}
        </ConfirmButton>
      </div>
    </div>
  );
}
