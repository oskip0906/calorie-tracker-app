import { useState } from "react";
import type { Goal } from "../shared/goal.js";
import { daySummary } from "./progress.js";
import { ConfirmButton, focus, limitAdvice, Modal, Notice, type Client } from "./ui.js";

type GoalProps = {
  goal: Goal | null | undefined;
  disabled: boolean;
  edit: (goal: Goal) => void;
  retry: () => void;
};

export function DaySummary({
  total,
  count,
  goal,
  disabled,
  edit,
  retry,
}: GoalProps & { total: number | null; count: number }) {
  const target = goal?.kcal ?? null;
  const { logged, difference, over, percent } = daySummary(total, target);
  const amount = target?.toLocaleString("en-US");

  return (
    <section className="summary" aria-label="Daily total">
      <div className="summary-side">
        <p className="metric">
          <strong className={logged === null ? "sum muted" : "sum"}>{logged ?? "–"}</strong>
          <span className="unit">
            kcal<span className="unit-more"> logged</span>
          </span>
        </p>
        {total !== null && (
          <p className="detail">
            {count} {count === 1 ? "entry" : "entries"}
          </p>
        )}
      </div>
      <div className="summary-side goal" aria-busy={goal === undefined}>
        {goal === undefined ? (
          <div className="skeleton goal-skeleton" aria-hidden="true" />
        ) : goal === null ? (
          <p className="goal-target">
            Goal unavailable
            <button className="quiet" disabled={disabled} onClick={retry}>
              Retry
            </button>
          </p>
        ) : target === null ? (
          <p className="goal-target">
            <button id="daily-goal" className="quiet accent" disabled={disabled} onClick={() => edit(goal)}>
              Set daily goal
            </button>
          </p>
        ) : (
          <>
            <p className="goal-target">
              <span>
                <b>{amount}</b> kcal target
              </span>
              <button
                id="daily-goal"
                className="quiet"
                disabled={disabled}
                onClick={() => edit(goal)}
                aria-label="Edit daily goal"
              >
                Edit
              </button>
            </p>
            <p className="detail" role="status" aria-atomic="true">
              {difference !== null && `${difference} kcal ${over ? "over target" : "remaining"}`}
            </p>
          </>
        )}
      </div>
      {/* Keep the bar's row in every state, so foods stay put while the goal loads. */}
      <div className="goal-bar">
        {target !== null && (
          <progress
            aria-label="Daily calorie goal"
            aria-valuetext={
              logged === null ? "Not logged" : `${logged} of ${amount} kcal logged, ${percent}%`
            }
            max={target}
            value={Math.min(total ?? 0, target)}
          />
        )}
      </div>
    </section>
  );
}

export function GoalEditor({
  db,
  goal,
  online,
  close,
}: {
  db: Client;
  goal: Goal;
  online: boolean;
  close: (saved?: Goal, reload?: boolean) => void;
}) {
  const [value, setValue] = useState(String(goal.kcal ?? ""));
  const [clear, setClear] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [reload, setReload] = useState(false);
  const invalid = !/^[1-9]\d{0,8}$/.test(value.trim());
  const cancel = () => close(undefined, reload);
  async function save(kcal: number | null) {
    if (busy || !online || reload) return;
    setBusy(true);
    const result = await db.rpc("goal_set", { kcal, version: goal.version });
    if (!result.error) return close(result.data);
    setBusy(false);
    if (result.status === 429) setError("Goal unchanged. " + limitAdvice);
    else {
      setReload(true);
      setError(
        result.status === 409 || result.status === 404
          ? "The goal changed elsewhere. Close to refresh it before editing again."
          : "Change unconfirmed. Close to check the current goal before trying again.",
      );
    }
  }
  return (
    <Modal
      title={clear ? "Clear daily goal?" : goal.kcal ? "Edit daily goal" : "Set daily goal"}
      cancel={cancel}
      busy={busy}
      actions={
        <>
          {!clear && goal.kcal && !reload && (
            <button
              className="quiet danger-ink"
              disabled={busy}
              onClick={() => {
                setError("");
                setClear(true);
              }}
            >
              Clear goal
            </button>
          )}
          <button className="outline" disabled={busy} onClick={cancel}>
            {reload ? "Close" : "Cancel"}
          </button>
          {!reload &&
            (clear ? (
              <ConfirmButton className="danger" disabled={busy || !online} onClick={() => save(null)}>
                {busy ? "Clearing…" : "Clear goal"}
              </ConfirmButton>
            ) : (
              <button className="primary" form="goal-form" type="submit" disabled={busy || !online}>
                {busy ? "Saving…" : "Save goal"}
              </button>
            ))}
        </>
      }
    >
      {clear ? (
        <p>Your logged foods stay in your journal.</p>
      ) : (
        <form
          id="goal-form"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (invalid) {
              setError("Enter a whole number from 1 to 999,999,999.");
              focus("goal-kcal");
            } else void save(Number(value));
          }}
        >
          <label>
            Daily target
            <div className="kcal-input-wrap">
              <input
                data-first
                id="goal-kcal"
                inputMode="numeric"
                autoComplete="off"
                placeholder="2000"
                disabled={busy || reload}
                value={value}
                aria-invalid={!!error && invalid}
                aria-describedby={error && invalid ? "goal-error" : "goal-help"}
                onChange={(event) => {
                  setValue(event.target.value);
                  setError("");
                }}
              />
              <span className="input-suffix" aria-hidden="true">
                kcal / day
              </span>
            </div>
            {error && invalid && (
              <span role="alert" className="correction" id="goal-error">
                {error}
              </span>
            )}
          </label>
          <p id="goal-help" className="small">
            Resets at midnight. Connected agents can read your goal, not change it.
          </p>
        </form>
      )}
      {!online && <Notice kind="warn">Reconnect to change your goal.</Notice>}
      {error && (!invalid || clear || reload) && (
        <Notice kind="bad">
          <span id="goal-error">{error}</span>
        </Notice>
      )}
    </Modal>
  );
}
