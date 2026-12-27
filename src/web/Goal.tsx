import { useState } from "react";
import { Button } from "@/components/teddyui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/teddyui/dialog";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/teddyui/field";
import { InputGroup, InputGroupAddon, InputGroupInput } from "@/components/teddyui/input";
import { Meter } from "@/components/teddyui/meter";
import { Skeleton } from "@/components/teddyui/skeleton";
import type { Goal } from "../shared/goal.js";
import { entryCount, limitAdvice } from "./format.js";
import { daySummary } from "./progress.js";
import { Confirm, focus, Notice, type Client } from "./ui.js";

type SummaryProps = {
  total: number | null;
  count: number;
  /** Undefined while it loads, null when it could not be read. */
  goal: Goal | null | undefined;
  disabled: boolean;
  edit: (goal: Goal) => void;
  retry: () => void;
};

export function DaySummary({ total, count, goal, disabled, edit, retry }: SummaryProps) {
  const target = goal?.kcal ?? null;
  const { logged, difference, over, percent } = daySummary(total, target);
  const amount = target?.toLocaleString("en-US");
  return (
    <section className="summary" aria-label="Daily total" data-over={over || undefined}>
      <p className="summary-total">
        <strong className="sum">{logged ?? "–"}</strong> kcal
      </p>
      <p className="summary-left" role="status" aria-atomic="true">
        {difference !== null && (
          <>
            <strong>{difference}</strong> kcal {over ? "over goal" : "left"}
          </>
        )}
      </p>
      {/* Keep the bar's row in every state, so foods stay put while the goal loads. */}
      <div className="summary-bar">
        {target !== null && (
          <Meter
            aria-label="Daily calorie goal"
            max={target}
            value={Math.min(total ?? 0, target)}
            getAriaValueText={() =>
              logged === null ? "Not logged" : `${logged} of ${amount} kcal logged, ${percent}%`
            }
          />
        )}
      </div>
      <p className="summary-count">{total === null ? "Nothing logged" : entryCount(count)}</p>
      <div className="summary-goal" aria-busy={goal === undefined}>
        {goal === undefined ? (
          <Skeleton style={{ width: 120 }} />
        ) : goal === null ? (
          <>
            Goal unavailable
            <Button variant="outline" size="sm" disabled={disabled} onClick={retry}>
              Retry
            </Button>
          </>
        ) : target === null ? (
          <Button id="daily-goal" variant="outline" size="sm" disabled={disabled} onClick={() => edit(goal)}>
            Set daily goal
          </Button>
        ) : (
          <>
            <span>
              Goal <strong>{amount}</strong>
            </span>
            <Button
              id="daily-goal"
              variant="ghost"
              size="sm"
              aria-label="Edit daily goal"
              disabled={disabled}
              onClick={() => edit(goal)}
            >
              Edit
            </Button>
          </>
        )}
      </div>
    </section>
  );
}

type EditorProps = {
  db: Client;
  goal: Goal;
  online: boolean;
  close: (saved?: Goal, reload?: boolean) => void;
};

export function GoalEditor({ db, goal, online, close }: EditorProps) {
  const [value, setValue] = useState(String(goal.kcal ?? ""));
  const [clearing, setClearing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [invalid, setInvalid] = useState(false);
  const [error, setError] = useState("");
  // After a conflict or a lost reply this copy of the goal is no longer safe to write.
  const [stale, setStale] = useState(false);

  async function save(kcal: number | null) {
    if (busy || !online || stale) return;
    setBusy(true);
    setError("");
    const result = await db.rpc("goal_set", { kcal, version: goal.version });
    if (!result.error) return close(result.data);
    setBusy(false);
    setClearing(false);
    if (result.status === 429) return setError("Goal unchanged. " + limitAdvice);
    setStale(true);
    setError(
      result.status === 409 || result.status === 404
        ? "The goal changed elsewhere. Close to refresh it before editing again."
        : "Change unconfirmed. Close to check the current goal before trying again.",
    );
  }

  if (clearing)
    return (
      <Confirm
        title="Clear daily goal?"
        description="Your logged foods stay in your journal."
        action={busy ? "Clearing…" : "Clear goal"}
        destructive
        busy={busy}
        disabled={!online}
        cancel={() => setClearing(false)}
        confirm={() => void save(null)}
      />
    );

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close(undefined, stale);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{goal.kcal ? "Edit daily goal" : "Set daily goal"}</DialogTitle>
        </DialogHeader>
        <form
          id="goal-form"
          onSubmit={(event) => {
            event.preventDefault();
            if (/^[1-9]\d{0,8}$/.test(value.trim())) return void save(Number(value));
            setInvalid(true);
            focus("goal-kcal");
          }}
        >
          <Field invalid={invalid} disabled={busy || stale}>
            <FieldLabel>Daily target</FieldLabel>
            <InputGroup>
              <InputGroupInput
                id="goal-kcal"
                inputMode="numeric"
                autoComplete="off"
                placeholder="2000"
                value={value}
                onChange={(event) => {
                  setValue(event.target.value);
                  setInvalid(false);
                }}
              />
              <InputGroupAddon>kcal / day</InputGroupAddon>
            </InputGroup>
            <FieldError id="goal-error" match={invalid}>
              Enter a whole number from 1 to 999,999,999.
            </FieldError>
            <FieldDescription>Connected agents can read your goal, not change it.</FieldDescription>
          </Field>
        </form>
        {!online && <Notice kind="warning">Reconnect to change your goal.</Notice>}
        {error && <Notice kind="destructive">{error}</Notice>}
        <DialogFooter>
          {goal.kcal !== null && !stale && (
            <Button className="footer-start" variant="ghost" disabled={busy} onClick={() => setClearing(true)}>
              Clear goal
            </Button>
          )}
          <DialogClose render={<Button variant="outline" disabled={busy} />}>
            {stale ? "Close" : "Cancel"}
          </DialogClose>
          {!stale && (
            <Button type="submit" form="goal-form" disabled={busy || !online}>
              {busy ? "Saving…" : "Save goal"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
