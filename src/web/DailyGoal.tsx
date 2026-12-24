import { useState } from "react";
import { dailyProgress, type Goal } from "../shared/goal.js";
import { ConfirmButton, limitAdvice, Modal, Notice, type Client } from "./ui.js";
import { Icon } from "./Icon.js";

const amount = (n: number) => n.toLocaleString("en-US") + " kcal";

export function DailyGoal({
  goal,
  total,
  disabled,
  edit,
  retry,
}: {
  goal: Goal | null | undefined;
  total: number | null;
  disabled: boolean;
  edit: (goal: Goal) => void;
  retry: () => void;
}) {
  if (goal === undefined)
    return (
      <section className="goal" aria-label="Daily goal" aria-busy="true">
        <div className="between">
          <div>
            <h3>Daily goal</h3>
            <p className="small">Loading…</p>
          </div>
        </div>
        <div className="skeleton" aria-hidden="true" />
      </section>
    );
  if (goal === null)
    return (
      <div className="goal">
        <Notice kind="warn">
          Daily goal unavailable.
          <button disabled={disabled} onClick={retry}>
            Retry
          </button>
        </Notice>
      </div>
    );
  const progress = goal.kcal && dailyProgress(goal.kcal, total);
  return (
    <section className="goal" aria-label="Daily goal">
      <div className="between">
        <div className="goal-head">
          <h3>Daily goal</h3>
          <span className="small">{goal.kcal ? amount(goal.kcal) : "Optional"}</span>
        </div>
        <button
          id="daily-goal"
          className="soft compact-btn"
          disabled={disabled}
          onClick={() => edit(goal)}
          aria-label={goal.kcal ? "Edit daily goal" : "Set daily goal"}
        >
          <Icon name={goal.kcal ? "edit" : "add"} />
          {goal.kcal ? "Edit" : "Set goal"}
        </button>
      </div>
      <div role="status" aria-atomic="true">
        {!progress && (
          <p className="small goal-hint">Set a goal to see how many calories you have left each day.</p>
        )}
        {progress && (
          <>
            <progress
              aria-label="Daily calorie goal"
              aria-valuetext={amount(progress.logged_kcal) + " logged of " + amount(progress.goal_kcal)}
              max={progress.goal_kcal}
              value={Math.min(progress.logged_kcal, progress.goal_kcal)}
            />
            <div className="goal-status">
              <strong>
                {progress.over_kcal
                  ? amount(progress.over_kcal) + " over"
                  : amount(progress.left_kcal) + " left"}
              </strong>
              {progress.warning && <span className="goal-warning">{progress.warning}</span>}
            </div>
          </>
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
              className="danger-ink"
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
        <p>This removes your goal and daily warnings. Your meals stay in the journal.</p>
      ) : (
        <form
          id="goal-form"
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            if (invalid) setError("Enter a whole number from 1 to 999,999,999.");
            else void save(Number(value));
          }}
        >
          <label>
            Daily goal (kcal)
            <input
              data-first
              id="goal-kcal"
              inputMode="numeric"
              autoComplete="off"
              disabled={busy || reload}
              value={value}
              aria-invalid={!!error && invalid}
              aria-describedby={error ? "goal-error" : "goal-help"}
              onChange={(event) => {
                setValue(event.target.value);
                setError("");
              }}
            />
          </label>
          <p id="goal-help" className="small">
            Use a positive whole number. This goal applies to every day. Progress resets at midnight in your
            journal time zone. Connected agents can read your goal and progress but can’t change your goal.
          </p>
        </form>
      )}
      {!online && <Notice kind="warn">Reconnect to change your goal.</Notice>}
      {error && (
        <Notice kind="bad">
          <span id="goal-error">{error}</span>
        </Notice>
      )}
    </Modal>
  );
}
