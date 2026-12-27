import { useEffect, useRef, useState, type KeyboardEvent, type ReactNode, type RefObject } from "react";
import {
  Autocomplete,
  AutocompleteContent,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
} from "@/components/teddyui/autocomplete";
import { Button } from "@/components/teddyui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/teddyui/collapsible";
import { DatePicker } from "@/components/teddyui/date-picker";
import { Field, FieldError, FieldLabel, FieldSet } from "@/components/teddyui/field";
import { Icon } from "@/components/teddyui/icon";
import { Input } from "@/components/teddyui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/teddyui/select";
import { Textarea } from "@/components/teddyui/textarea";
import type { Entry } from "../shared/meal.js";
import {
  blankFood,
  decimal,
  inspect,
  makeDraft,
  occurrences,
  parseTime,
  repeatDraft,
  unfinished,
  type FoodDraft,
} from "./draft.js";
import type { Food } from "./foods.js";
import { kcal, monthDay, pretty, toDate, toDay } from "./format.js";
import { Confirm, ConfirmButton, focus, IconButton, Notice, Review, type Client } from "./ui.js";

// Holds back navigation while a draft is unsaved. Returns false when there is
// nothing to lose, or keeps the callback until the person chooses Discard.
export type DraftGuard = (proceed: () => void) => boolean;
// "saved" changed the journal, "info" did not, and "check" could not tell, so it
// sends the person to the day where they can look.
export type Outcome =
  | { kind: "saved"; text: string; entry?: Entry }
  | { kind: "info"; text: string }
  | { kind: "check"; text: string; day: string };
export type Finish = (outcome: Outcome) => void;

export const gone: Outcome = { kind: "info", text: "This entry is no longer available." };

type FormProps = {
  db: Client;
  zone: string;
  /** The day on screen. New entries start on it. */
  date: string;
  online: boolean;
  entry: Entry | null;
  /** An earlier entry to log again, as a new one. */
  repeat?: Entry;
  foods?: Food[];
  cancel: () => void;
  finish: Finish;
  guard?: RefObject<DraftGuard | undefined>;
};

export function FoodForm(props: FormProps) {
  const { db, zone, date, online, entry, repeat, foods = [], cancel, finish, guard } = props;
  const [base, setBase] = useState(entry);
  const [original, setOriginal] = useState(() =>
    repeat ? repeatDraft(repeat, date, zone) : makeDraft(entry, date, zone),
  );
  const [draft, setDraft] = useState(original);
  const [showMore, setShowMore] = useState(() => !!original.notes || (!!entry && original.day !== date));
  const [discard, setDiscard] = useState<{ proceed?: () => void }>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [recovery, setRecovery] = useState<"unconfirmed" | "conflict">();
  const [latest, setLatest] = useState<Entry>();
  const formRef = useRef<HTMLFormElement>(null);

  const dirty = JSON.stringify(draft) !== JSON.stringify(original);
  const options = occurrences(draft, base, zone);
  const { day, time, choice, items, notes } = draft;
  const isGrouped = draft.grouped || items.length > 1;
  const firstField = isGrouped ? "label" : "food0";

  const { errors, meal } = inspect(draft, options);
  // Explain wrong values where they are. Point out blanks once, beside Save.
  const wrong = (id: string) => errors.has(id) && !unfinished(draft, id);
  const hint = dirty ? [...errors].find(([id]) => !wrong(id))?.[1] : undefined;
  const showDetails = showMore || wrong("notes") || wrong("day");

  useEffect(() => {
    // A Field gives its input the ID after the first render.
    focus(firstField);
    formRef.current?.scrollIntoView({ block: "nearest" });
  }, []);

  // The Save button that had focus is gone, so move to what replaced the form.
  const recovering = latest ? "latest" : recovery;
  useEffect(() => {
    if (recovering) focus("entry-recovery");
  }, [recovering]);

  useEffect(() => {
    if (!guard) return;
    guard.current = (proceed) => {
      if (busy) return true;
      if (!dirty || recovery) return false;
      setDiscard({ proceed });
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

  function update(change: Partial<FoodDraft>) {
    setDraft((prev) => ({ ...prev, ...change }));
    setError("");
  }
  function setItem(index: number, change: Partial<Food | typeof blankFood>) {
    setDraft((prev) => ({
      ...prev,
      items: prev.items.map((item, i) =>
        i === index ? { ...item, ...change, kcal: String(change.kcal ?? item.kcal) } : item,
      ),
    }));
    setError("");
  }

  function discardDraft() {
    if (discard?.proceed) discard.proceed();
    else if (base !== entry) finish({ kind: "info", text: "Changes canceled." });
    else cancel();
  }

  function requestClose() {
    if (busy) return;
    if (recovery === "unconfirmed")
      return finish({
        kind: "check",
        text: "Change unconfirmed. Check the journal before trying again.",
        day: base ? date : day,
      });
    if (dirty) return setDiscard({});
    if (recovery) return finish({ kind: "check", text: "Check the latest entry before making changes.", day: date });
    discardDraft();
  }

  async function checkEntry() {
    if (!base) return;
    setBusy(true);
    const current = await db.rpc("meal_get", { id: base.id });
    if (!current.error) {
      setLatest(current.data);
      setError("");
    } else if (current.status === 404) {
      return finish(gone);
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
    if (!result.error) return finish({ kind: "saved", text: base ? "Changes saved." : "Food added.", entry: result.data });

    if (base && result.status === 409) {
      setRecovery("conflict");
      return checkEntry();
    }
    if (base && result.status === 404) return finish(gone);
    if (!result.status || result.status >= 500) {
      // Browser writes have no durable receipt. Never re-enable submit on an ambiguous reply.
      setRecovery("unconfirmed");
      setError(
        base
          ? "We couldn’t confirm this change. Check the current entry before deciding what to do."
          : "We couldn’t confirm this save. Check the journal before adding it again.",
      );
    } else if (result.status === 429) {
      const [outcome, limit] = base ? ["Changes not saved.", "edit"] : ["Food not saved.", "entry"];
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

  const discardDialog = discard && (
    <Confirm
      title="Discard changes?"
      description="Your unsaved edits will be lost."
      keep="Keep editing"
      action="Discard"
      destructive
      cancel={() => setDiscard(undefined)}
      confirm={discardDraft}
    />
  );

  if (latest)
    return (
      <div className="food-form" id="entry-recovery" tabIndex={-1} role="region" aria-label="Entry changed">
        <p>
          <strong>{recovery === "conflict" ? "This entry changed elsewhere" : "Current saved entry"}</strong>
          <br />
          <span className="quiet small">Load the latest version, then reapply any changes.</span>
        </p>
        <div className="compare">
          <div>
            <span className="quiet small">Latest saved</span>
            <Review meal={latest} zone={zone} />
          </div>
          {base && (
            <div>
              <span className="quiet small">Previous version</span>
              <Review meal={base} zone={zone} />
            </div>
          )}
        </div>
        <div className="form-actions">
          <Button variant="outline" onClick={requestClose}>
            Cancel
          </Button>
          <ConfirmButton onClick={() => reload(latest)}>Load latest</ConfirmButton>
        </div>
        {discardDialog}
      </div>
    );

  if (recovery)
    return (
      <div className="food-form" id="entry-recovery" tabIndex={-1} role="region" aria-label="Save unconfirmed">
        {error && <Notice kind="destructive">{error}</Notice>}
        <div className="form-actions">
          <Button variant="outline" disabled={busy} onClick={requestClose}>
            Close
          </Button>
          <Button disabled={busy || !online} onClick={base ? () => void checkEntry() : requestClose}>
            {busy ? "Checking…" : base ? "Check entry" : "Check journal"}
          </Button>
        </div>
        {discardDialog}
      </div>
    );

  const field = (id: string, label: string, control: ReactNode, className = id.replace(/\d+$/, "")) => (
    <Field className={"field-" + className} invalid={wrong(id)}>
      <FieldLabel>{label}</FieldLabel>
      {control}
      <FieldError id={id + "-error"} match={wrong(id)}>
        {errors.get(id)}
      </FieldError>
    </Field>
  );
  const timeField = field(
    "time",
    "Time",
    <TimeInput value={time} change={(next) => update({ time: next, choice: "" })} />,
  );
  const total = items.reduce(
    (sum, item) => sum + (decimal.test(item.kcal.trim()) ? Number(item.kcal) : 0),
    0,
  );

  return (
    <>
      <form
        ref={formRef}
        id={base ? "food-form-" + base.id : "food-form-new"}
        className="food-form"
        aria-label={base ? "Edit entry" : "Add food"}
        noValidate
        onKeyDown={(event) => {
          if (event.key !== "Escape" || event.defaultPrevented || popupOpen(event)) return;
          event.preventDefault();
          requestClose();
        }}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        {error && <Notice kind="destructive">{error}</Notice>}
        {!online && <Notice kind="warning">You’re offline. Reconnect to save.</Notice>}

        {isGrouped && (
          <div className="form-row form-head">
            {field(
              "label",
              "Entry name",
              <Input
                id="label"
                autoComplete="off"
                placeholder={items[0].food.trim() || "Lunch"}
                value={draft.label}
                onChange={(event) => update({ label: event.target.value })}
              />,
            )}
            {timeField}
          </div>
        )}

        <FieldSet aria-label={isGrouped ? "Items" : "Food"} className="form-items">
          {items.map((item, i) => (
            <div className="form-row" key={i}>
              {!isGrouped && timeField}
              {field(
                "food" + i,
                "Food",
                <FoodInput
                  id={"food" + i}
                  label={isGrouped ? `Food ${i + 1}` : "Food"}
                  value={item.food}
                  foods={foods}
                  change={(change) => setItem(i, change)}
                />,
              )}
              {field(
                "portion" + i,
                "Portion",
                <Input
                  id={"portion" + i}
                  aria-label={isGrouped ? `Portion for food ${i + 1}` : "Portion"}
                  autoComplete="off"
                  placeholder="Optional"
                  value={item.portion}
                  onChange={(event) => setItem(i, { portion: event.target.value })}
                />,
              )}
              {field(
                "kcal" + i,
                "Calories",
                <Input
                  id={"kcal" + i}
                  aria-label={isGrouped ? `Calories (kcal) for food ${i + 1}` : "Calories (kcal)"}
                  inputMode="decimal"
                  autoComplete="off"
                  required
                  value={item.kcal}
                  onChange={(event) => setItem(i, { kcal: event.target.value })}
                />,
              )}
              {items.length > 1 && (
                <IconButton
                  className="form-remove"
                  icon="x"
                  label={`Remove food ${i + 1}`}
                  onClick={() => {
                    update({ items: items.filter((_, j) => j !== i) });
                    focus("food" + Math.min(i, items.length - 2));
                  }}
                />
              )}
            </div>
          ))}
        </FieldSet>

        {options.length > 1 && (
          <Field className="field-offset">
            <FieldLabel nativeLabel={false} render={<div />}>
              This time occurs twice ({zone}). Choose one.
            </FieldLabel>
            <Select
              items={options.map((value, i) => ({ value, label: `${i ? "Second" : "First"} · UTC${value.slice(-6)}` }))}
              value={choice || null}
              onValueChange={(next) => update({ choice: next ?? "" })}
            >
              <SelectTrigger id="offset">
                <SelectValue placeholder="Choose an offset" />
              </SelectTrigger>
              <SelectContent>
                {options.map((value, i) => (
                  <SelectItem key={value} value={value}>
                    {i ? "Second" : "First"} · UTC{value.slice(-6)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
        )}

        <Collapsible open={showDetails} onOpenChange={setShowMore}>
          <div className="form-tools">
            <Button
              id="add-item"
              variant="ghost"
              size="sm"
              disabled={items.length >= 50}
              onClick={() => {
                update({ items: [...items, { ...blankFood }], grouped: true });
                focus("food" + items.length);
              }}
            >
              <Icon name="plus" />
              Add item
            </Button>
            <CollapsibleTrigger render={<Button id="more-options" variant="ghost" size="sm" />}>
              Date and notes
              <Icon name="chevron-down" className="teddy-chevron" />
            </CollapsibleTrigger>
            <span className="quiet small">
              {[
                base && day !== original.day
                  ? "Moves to " + pretty(day, monthDay)
                  : !showDetails && day !== date && pretty(day, monthDay),
                !showDetails && notes.trim() && "Has a note",
              ]
                .filter(Boolean)
                .join(" · ")}
            </span>
            {isGrouped && (
              <p className="form-total">
                Total: <strong>{kcal(total)}</strong> kcal
              </p>
            )}
          </div>
          <CollapsibleContent>
            <div className="form-row form-details">
              <Field className="field-day" invalid={wrong("day")}>
                <FieldLabel htmlFor="day">Date ({zone})</FieldLabel>
                <DatePicker
                  id="day"
                  value={toDate(day)}
                  onValueChange={(next) => next && update({ day: toDay(next), choice: "" })}
                />
                <FieldError match={wrong("day")}>{errors.get("day")}</FieldError>
              </Field>
              {field(
                "notes",
                "Notes",
                <Textarea
                  id="notes"
                  rows={1}
                  placeholder="Optional"
                  value={notes}
                  onChange={(event) => update({ notes: event.target.value })}
                />,
              )}
            </div>
          </CollapsibleContent>
        </Collapsible>

        <div className="form-actions">
          {hint && (
            <span className="quiet small" id="entry-hint">
              {hint}
            </span>
          )}
          <Button id="cancel-entry" variant="outline" disabled={busy} onClick={requestClose}>
            Cancel
          </Button>
          <Button
            type="submit"
            disabled={!online || busy || !meal || (!!base && !dirty)}
            aria-describedby={hint ? "entry-hint" : undefined}
          >
            {busy ? "Saving…" : "Save entry"}
          </Button>
        </div>
      </form>
      {/* Outside the form, so its keys never reach the form's own handler. */}
      {discardDialog}
    </>
  );
}

// Escape closes an open suggestion list, menu or calendar first.
function popupOpen(event: KeyboardEvent<HTMLFormElement>) {
  const target = event.target as HTMLElement;
  return (
    !event.currentTarget.contains(target) ||
    (target.role === "combobox" && target.getAttribute("aria-expanded") === "true")
  );
}

type FoodInputProps = {
  id: string;
  label: string;
  value: string;
  foods: Food[];
  change: (change: Partial<Food>) => void;
};

function FoodInput({ id, label, value, foods, change }: FoodInputProps) {
  return (
    <Autocomplete
      items={foods}
      itemToStringValue={(food: Food) => food.food}
      value={value}
      limit={8}
      onValueChange={(next, { reason }) => {
        const picked = reason === "item-press" ? foods.find((food) => food.food === next) : undefined;
        change(picked ?? { food: next });
        if (picked) focus(id.replace("food", "kcal"));
      }}
    >
      <AutocompleteInput id={id} aria-label={label} autoComplete="off" required />
      <AutocompleteContent className="food-options">
        <AutocompleteList>
          {(food: Food) => (
            <AutocompleteItem key={food.food} value={food}>
              <span className="food-option">
                {food.food} <span className="quiet">{food.portion}</span>
              </span>
              <span className="mono">{food.kcal}</span>
            </AutocompleteItem>
          )}
        </AutocompleteList>
      </AutocompleteContent>
    </Autocomplete>
  );
}

// The browser's own time field follows the device's 12 or 24-hour setting.
// Type the same 24-hour time the journal shows instead.
function TimeInput({ value, change }: { value: string; change: (time: string) => void }) {
  const [text, setText] = useState(value);
  return (
    <Input
      id="time"
      inputMode="numeric"
      autoComplete="off"
      maxLength={5}
      placeholder="19:41"
      required
      value={value && parseTime(text) !== value ? value : text}
      onFocus={(event) => event.currentTarget.select()}
      onChange={(event) => {
        setText(event.target.value);
        change(parseTime(event.target.value));
      }}
      onBlur={() => value && setText(value)}
    />
  );
}
