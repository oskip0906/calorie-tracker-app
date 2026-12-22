import { useEffect, useState } from "react";
import { focus, Heading, Notice, validZone, ZoneField, type Client } from "./ui.js";

// Only a pairing code can cross the redirect, never an arbitrary return URL.
const pairing = /^#connections\/[0-9A-F]{12}$/;
const pending = "connection-request";
try {
  const hash = sessionStorage.getItem(pending);
  sessionStorage.removeItem(pending);
  if (!location.hash && hash && pairing.test(hash)) history.replaceState(null, "", hash);
} catch {
  // The request can also be entered in Connections after sign-in.
}

function signIn() {
  try {
    if (pairing.test(location.hash)) sessionStorage.setItem(pending, location.hash);
  } catch {
    // Browser storage is optional.
  }
  location.assign("/api/login");
}

export function Start({
  db,
  lost,
  online,
  refresh,
}: {
  db: Client | null;
  lost: boolean;
  online: boolean;
  refresh: () => void;
}) {
  const [zone, setZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => focus("heading"), [db]);

  async function start(leave: boolean) {
    if (!db || busy || !online) return;
    if (!leave && !validZone(zone)) {
      setError("Choose a valid time zone from the list.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (leave) return await db.logout();
      const result = await db.rpc("profile_set", { timezone: zone });
      if (result.error) throw Error();
      refresh();
    } catch {
      setError(leave ? "Could not sign out. Please retry." : "Could not save the time zone. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flow">
      <Heading>{db ? "Set up your history" : "Your meal history"}</Heading>
      <section className="card">
        {db ? (
          <>
            <ZoneField value={zone} change={setZone} />
            {error && <Notice kind="bad">{error}</Notice>}
            <button className="primary" disabled={busy || !online} onClick={() => void start(false)}>
              Confirm time zone
            </button>
            <button disabled={busy || !online} onClick={() => void start(true)}>
              Sign out
            </button>
          </>
        ) : (
          <>
            {lost && <Notice kind="warn">Session ended. Sign in again to open your history.</Notice>}
            {new URLSearchParams(location.search).get("signin") === "failed" && (
              <Notice kind="bad">Sign-in failed. Please try again.</Notice>
            )}
            <p>Open your private history across devices.</p>
            <button className="primary" disabled={!online} onClick={signIn}>
              Sign in
            </button>
          </>
        )}
      </section>
    </div>
  );
}
