import { useEffect, useRef, useState, type RefObject } from "react";
import type { Entry } from "../shared/meal.js";
import {
  blankFood,
  decimal,
  inspect,
  makeDraft,
  occurrences,
  parseTime,
  unfinished,
} from "./draft.js";
import { Icon } from "./Icon.js";
import { ConfirmButton, focus, kcal, Notice, pretty, Review, stamp, type Client } from "./ui.js";

// Holds back navigation while a draft is unsaved. Returns false when there is
// nothing to lose, or keeps the callback until the person chooses Discard.
export type DraftGuard = (proceed: () => void) => boolean;

const monthDay = { month: "short", day: "numeric" } as const;

type FormProps = {
  db: Client;
  zone: string;
  date: string;
  online: boolean;
  entry: Entry | null;
  cancel: () => void;
  finish: (message: string, entry?: Entry, inspectDay?: string) => void;
  guard?: RefObject<DraftGuard | undefined>;
};

export function FoodForm({ db, zone, date, online, entry, cancel, finish, guard }: FormProps) {
  const [base, setBase] = useState(entry);
  const [original, setOriginal] = useState(() => makeDraft(entry, date, zone));
  const [draft, setDraft] = useState(original);
  const [showMore, setShowMore] = useState(() => !!entry?.notes || (!!entry && original.day !== date));
  const [discard, setDiscard] = useState<{ proceed?: () => void }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<"unconfirmed" | "conflict">();
  const [latest, setLatest] = useState<Entry>();

  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const options = occurrences(draft, base, zone);
  const { day, time, choice, label, items, notes, grouped } = draft;
  const isGrouped = grouped || items.length > 1;
  const formId = base ? `food-form-${base.id}` : "food-form-new";
  const formRef = useRef<HTMLFormElement>(null);
  const firstField = isGrouped ? "label" : "food0";

  const { errors, meal } = inspect(draft, options);
  // Explain wrong values where they are. Point out blanks once, beside Save.
  const shown = (id: string) => errors.has(id) && !unfinished(draft, id);
  const hint = dirty ? [...errors].find(([id]) => !shown(id))?.[1] : undefined;
  const showDetails = showMore || shown("notes") || shown("day");

  useEffect(() => {
    document.getElementById(firstField)?.focus({ preventScroll: true });
    formRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  useEffect(() => {
    if (!guard) return;
    guard.current = (proceed) => {
      if (busy) return true;
      if (!dirty || recovery) return false;
      setDiscard({ proceed });
      focus("discard");
      return true;
    };
    return () => {
      guard.current = undefined;
    };
  }, [guard, dirty, busy, recovery]);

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
    .filter((item) => decimal.test(item.kcal.trim()))
    .map((item) => Number(item.kcal));
  const liveTotal = parsedKcals.reduce((sum, value) => sum + value, 0);

  function update(change: Partial<typeof draft>) {
    setDraft((prev) => ({ ...prev, ...change }));
    setError("");
  }

  function setItem(index: number, change: Partial<typeof blankFood>) {
    update({ items: items.map((item, i) => (i === index ? { ...item, ...change } : item)) });
  }

  function fieldProps(id: string) {
    const wrong = shown(id);
    return { id, "aria-invalid": wrong, "aria-describedby": wrong ? id + "-error" : undefined };
  }

  function correction(id: string) {
    return (
      shown(id) && (
        <span role="alert" className="correction" id={id + "-error"}>
          {errors.get(id)}
        </span>
      )
    );
  }

  function keepEditing() {
    setDiscard(undefined);
    focus(firstField);
  }

  function discardDraft() {
    if (discard?.proceed) discard.proceed();
    else if (recovery || base !== entry) finish("Changes canceled.");
    else cancel();
  }

  function requestClose() {
    if (busy) return;
    if (dirty && recovery !== "unconfirmed") return setDiscard({});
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
  }

  async function submit() {
    if (!online || busy || recovery || discard || !meal) return;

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
            keepEditing();
          }
        }}
      >
        <p className="confirm-text">
          <strong>Discard changes?</strong>
          <span className="small">Your unsaved edits will be lost.</span>
        </p>
        <div className="inline-actions">
          <button id="discard" type="button" className="outline" autoFocus onClick={keepEditing}>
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

  const timeField = (
    <label className="composer-time">
      <span>Time</span>
      <TimeInput {...fieldProps("time")} value={time} change={(time) => update({ time, choice: "" })} />
      {correction("time")}
    </label>
  );
  const itemFields = (i: number) => {
    const item = items[i] ?? blankFood;
    const name = (single: string, grouped: string) => (isGrouped ? grouped : single);
    return (
      <>
        <label className="composer-food">
          <span>Food</span>
          <input
            {...fieldProps("food" + i)}
            aria-label={name("Food", `Food ${i + 1}`)}
            required
            autoComplete="off"
            value={item.food}
            onChange={(e) => setItem(i, { food: e.target.value })}
          />
          {correction("food" + i)}
        </label>
        <label className="composer-portion">
          <span>Portion</span>
          <input
            {...fieldProps("portion" + i)}
            aria-label={name("Portion", `Portion for food ${i + 1}`)}
            autoComplete="off"
            placeholder="Optional"
            value={item.portion}
            onChange={(e) => setItem(i, { portion: e.target.value })}
          />
          {correction("portion" + i)}
        </label>
        <label className="composer-kcal">
          <span>Calories</span>
          <input
            {...fieldProps("kcal" + i)}
            aria-label={name("Calories (kcal)", `Calories (kcal) for food ${i + 1}`)}
            inputMode="decimal"
            autoComplete="off"
            required
            value={item.kcal}
            onChange={(e) => setItem(i, { kcal: e.target.value })}
          />
          {correction("kcal" + i)}
        </label>
      </>
    );
  };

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
      {error && <Notice kind="bad">{error}</Notice>}
      {!online && <Notice kind="warn">You’re offline. Reconnect to save.</Notice>}

      {isGrouped ? (
        <>
          <div className="composer-grid grouped-head">
            <label>
              <span>Entry name</span>
              <input
                {...fieldProps("label")}
                required
                autoComplete="off"
                value={label}
                onChange={(e) => update({ label: e.target.value })}
              />
              {correction("label")}
            </label>
            {timeField}
          </div>
          <fieldset>
            <legend className="sr">Items</legend>
            <div className="composer-grid ingredient-head" aria-hidden="true">
              <span>Food</span>
              <span>Portion</span>
              <span className="composer-kcal">Calories</span>
            </div>
            {items.map((_, i) => (
              <div className="composer-grid ingredient" key={i}>
                {itemFields(i)}
                {items.length > 1 && (
                  <button
                    type="button"
                    className="icon"
                    aria-label={`Remove food ${i + 1}`}
                    title="Remove"
                    onClick={() => {
                      update({ items: items.filter((_, j) => j !== i) });
                      focus("food" + Math.min(i, items.length - 2));
                    }}
                  >
                    <Icon name="close" />
                  </button>
                )}
              </div>
            ))}
            <div className="composer-grid ingredient-foot">
              <button
                type="button"
                className="quiet accent"
                disabled={items.length >= 50}
                onClick={() => {
                  update({ items: [...items, { ...blankFood }] });
                  focus("food" + items.length);
                }}
              >
                <Icon name="add" />
                Add item
              </button>
              <p className="ingredient-total">
                Total: <b>{kcal(liveTotal)}</b> kcal
              </p>
            </div>
          </fieldset>
        </>
      ) : (
        <div className="composer-grid composer-single">
          {timeField}
          {itemFields(0)}
        </div>
      )}

      {options.length > 1 && (
        <label>
          <span>This time occurs twice ({zone}). Choose one.</span>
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
        </label>
      )}

      <div className={showDetails ? "composer-foot is-open" : "composer-foot"}>
        <div className="composer-meta">
          <button
            type="button"
            className="quiet meta-toggle"
            aria-expanded={showDetails}
            onClick={() => setShowMore(!showDetails)}
          >
            More options
            <Icon name="down" />
          </button>
          {base && day !== original.day ? (
            <span className="small">Moves to {pretty(day, monthDay)}</span>
          ) : (
            !showDetails && day !== date && <span className="small">{pretty(day, monthDay)}</span>
          )}
          {!showDetails && notes.trim() && <span className="small">Has a note</span>}
        </div>
        {showDetails && (
          <div className="composer-extra">
            <label>
              <span>
                Date <span className="small">({zone})</span>
              </span>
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
              <span>Notes</span>
              <textarea
                {...fieldProps("notes")}
                rows={1}
                placeholder="Optional"
                value={notes}
                onChange={(e) => update({ notes: e.target.value })}
              />
              {correction("notes")}
            </label>
          </div>
        )}
        <div className="composer-actions">
          {hint && (
            <span className="small" id="entry-hint">
              {hint}
            </span>
          )}
          <button type="button" className="quiet" disabled={busy} onClick={requestClose}>
            Cancel
          </button>
          <button
            type="submit"
            className="primary"
            disabled={!online || busy || !meal || (!!base && !dirty)}
            aria-describedby={hint ? "entry-hint" : undefined}
          >
            {busy ? "Saving…" : "Save entry"}
          </button>
        </div>
      </div>
    </form>
  );
}

// The browser's own time field follows the device's 12 or 24-hour setting.
// Type the same 24-hour time the journal shows instead.
function TimeInput({
  value,
  change,
  ...field
}: {
  id: string;
  value: string;
  change: (time: string) => void;
}) {
  const [text, setText] = useState(value);
  return (
    <input
      {...field}
      inputMode="numeric"
      autoComplete="off"
      maxLength={5}
      placeholder="19:41"
      required
      value={value && parseTime(text) !== value ? value : text}
      onFocus={(e) => e.currentTarget.select()}
      onChange={(e) => {
        setText(e.target.value);
        change(parseTime(e.target.value));
      }}
      onBlur={() => value && setText(value)}
    />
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
