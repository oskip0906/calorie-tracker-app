import { useState } from "react";
import type { Entry } from "../shared/meal.js";
import { gone, type Finish } from "./FoodForm.js";
import { entryName } from "./foods.js";
import { stamp } from "./format.js";
import { Confirm, Notice, Review, type Client } from "./ui.js";

type Props = { db: Client; zone: string; online: boolean; entry: Entry; cancel: () => void; finish: Finish };

export function DeleteFood({ db, zone, online, entry, cancel, finish }: Props) {
  const [base, setBase] = useState(entry);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [unsure, setUnsure] = useState(false);
  const [latest, setLatest] = useState<Entry>();

  async function checkEntry() {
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

  async function remove() {
    if (!online || busy) return;
    setBusy(true);
    setError("");
    const result = await db.rpc("meal_delete", { id: base.id, revision: base.revision });
    if (!result.error) return finish({ kind: "saved", text: "Food deleted." });
    if (result.status === 404) return finish(gone);
    if (result.status === 409) {
      setUnsure(true);
      return checkEntry();
    }
    if (!result.status || result.status >= 500) {
      setUnsure(true);
      setError("We couldn’t confirm this deletion. Check the entry before trying again.");
    } else if (result.status === 429) {
      setError("Food not deleted. The app may be busy. Try again later.");
    } else {
      setError("Deletion rejected. Try again.");
    }
    setBusy(false);
  }

  if (latest)
    return (
      <Confirm
        title="This entry changed before deletion"
        action="Review latest"
        cancel={cancel}
        confirm={() => {
          setBase(latest);
          setLatest(undefined);
          setUnsure(false);
        }}
      >
        <Review meal={latest} zone={zone} />
      </Confirm>
    );
  if (unsure)
    return (
      <Confirm
        title="Deletion unconfirmed"
        keep="Close"
        action={busy ? "Checking…" : "Check entry"}
        busy={busy}
        disabled={!online}
        cancel={() => finish({ kind: "check", text: "Check the journal before trying again.", day: entry.day })}
        confirm={() => void checkEntry()}
      >
        {error && <Notice kind="destructive">{error}</Notice>}
      </Confirm>
    );
  return (
    <Confirm
      title={`Delete “${entryName(base)}”?`}
      description={`${stamp(base.occurred_at, zone)} · Can’t be undone.`}
      action={busy ? "Deleting…" : "Delete"}
      destructive
      busy={busy}
      disabled={!online}
      cancel={cancel}
      confirm={() => void remove()}
    >
      {error && <Notice kind="destructive">{error}</Notice>}
      {!online && <Notice kind="warning">Reconnect to delete this entry.</Notice>}
    </Confirm>
  );
}
