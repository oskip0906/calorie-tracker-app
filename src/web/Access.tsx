import { useState } from "react";
import { Icon } from "./Icon.js";
import supper from "./supper.svg?no-inline";
import { focus, Heading, limitAdvice, Notice, validZone, ZoneField, type Client } from "./ui.js";

export type Access =
  | "loading"
  | "login"
  | "expired"
  | "failed"
  | { db: Client; zone: string | null; denied?: boolean };

// The adapter's original pairing URL is a public contract. Carry only a
// well-formed request across the provider redirect, never a return URL.
export const pairing = /^#connections\/([0-9A-F]{12})$/;
const pending = "connection-request";

export function restorePairing() {
  try {
    const hash = sessionStorage.getItem(pending);
    sessionStorage.removeItem(pending);
    if (!location.hash && hash && pairing.test(hash)) history.replaceState(null, "", hash);
  } catch {
    // The code can also be entered in Agents after sign-in.
  }
}

function signIn() {
  try {
    if (pairing.test(location.hash)) sessionStorage.setItem(pending, location.hash);
  } catch {
    // Browser storage is optional.
  }
  location.assign("/api/login");
}

export function providerName() {
  return (
    import.meta.env.VITE_PROVIDER_NAME?.trim() ||
    (location.hostname === "127.0.0.1" ? "local sign-in" : "OpenID Connect")
  );
}

export function Start({ access, online, refresh }: { access: Access; online: boolean; refresh: () => void }) {
  const [zone, setZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  const [zoneError, setZoneError] = useState("");
  const failed = new URLSearchParams(location.search).get("signin") === "failed";
  const locked = busy || !online;

  async function start(leave: boolean) {
    if (typeof access === "string" || locked || (full && !leave)) return;
    if (!leave && !validZone(zone)) {
      setZoneError("Choose a valid time zone from the list.");
      focus("zone");
      return;
    }
    setBusy(true);
    setError("");
    try {
      if (leave) return await access.db.logout();
      const result = await access.db.rpc("profile_set", { timezone: zone });
      if (result.error && result.code === "full") return setFull(true);
      if (result.status === 429) return setError(`Your time zone wasn’t saved. ${limitAdvice}`);
      if (result.error) throw Error();
      refresh();
    } catch {
      setError(leave ? "Could not sign out. Please retry." : "Could not save the time zone. Please retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="access">
      <img src={supper} alt="" />
      <div className="stack">
        {access === "loading" ? (
          <>
            <Heading>Checking access…</Heading>
            <p role="status">Looking for your journal.</p>
          </>
        ) : access === "failed" ? (
          <>
            <Heading>Journal unavailable</Heading>
            <Notice kind="bad">We couldn’t check your access. Check your connection and try again.</Notice>
            <button className="primary" disabled={!online} onClick={refresh}>
              Retry
            </button>
          </>
        ) : typeof access === "string" ? (
          <>
            <Heading>
              {access === "expired" ? "Session expired" : failed ? "Sign-in failed" : "Your meal journal"}
            </Heading>
            {failed ? (
              <Notice kind="bad">Sign-in was canceled or unavailable. Try again when you’re ready.</Notice>
            ) : (
              <p className="muted">
                {access === "expired"
                  ? "Sign in again to open your journal."
                  : "Sign in to record meals and see your history across devices."}
              </p>
            )}
            <button className="primary" disabled={!online} onClick={signIn}>
              Continue with {providerName()} <Icon name="arrow" />
            </button>
            <p className="small">Use the same account each time to open the same journal.</p>
          </>
        ) : (
          <>
            {access.denied ? (
              <>
                <Heading>Access denied</Heading>
                <p>You don’t have access to this request.</p>
                <button className="primary" disabled={locked} onClick={refresh}>
                  Return to journal
                </button>
              </>
            ) : full ? (
              <>
                <Heading>Calorie Tracker is full</Heading>
                <p role="status">
                  We can’t create a new journal right now. If you already have one, sign out and use the
                  account you used to create it.
                </p>
              </>
            ) : (
              <>
                <Heading>Set your time zone</Heading>
                <p>
                  Meals are grouped by day in this time zone on all your devices. You can change it in
                  Settings.
                </p>
                <ZoneField
                  value={zone}
                  change={(v) => {
                    setZone(v);
                    setZoneError("");
                  }}
                  error={zoneError}
                />
                <button className="primary" disabled={locked} onClick={() => void start(false)}>
                  Confirm time zone
                </button>
              </>
            )}
            {error && <Notice kind="bad">{error}</Notice>}
            <button disabled={locked} onClick={() => void start(true)}>
              Sign out
            </button>
          </>
        )}
      </div>
    </section>
  );
}
