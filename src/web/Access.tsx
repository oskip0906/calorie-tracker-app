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

const pending = "authorization-ticket";
const fragmentTicket = () => /^#authorize=([A-Za-z0-9_.-]{1,8192})$/.exec(location.hash)?.[1];

// The signed request is local to this tab. The provider only ever sees the
// normal sign-in callback. Never use a client-supplied return URL here.
export function captureAuthorization() {
  if (new URLSearchParams(location.search).get("signin") === "failed") return clearAuthorization();
  const ticket = fragmentTicket();
  if (!ticket) return;
  try {
    sessionStorage.setItem(pending, ticket);
    history.replaceState(history.state, "", location.pathname + location.search);
  } catch {
    // A signed-in user can still review the request from the fragment.
  }
}

export function authorizationTicket() {
  // Writes can fail even when storage is readable. Prefer the current request.
  const ticket = fragmentTicket();
  if (ticket) return ticket;
  try {
    return sessionStorage.getItem(pending) ?? "";
  } catch {
    return "";
  }
}

export function clearAuthorization() {
  try {
    sessionStorage.removeItem(pending);
  } catch {
    // Storage may be disabled.
  }
  if (location.hash.startsWith("#authorize=")) history.replaceState(history.state, "", "/");
}

function signIn() {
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
  const connecting = !!authorizationTicket();
  const description = (
    <p className="muted">Calorie Tracker lets you log meals, add up calories and review your history.</p>
  );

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
            {description}
            <Notice kind="bad">We couldn’t check your access. Check your connection and try again.</Notice>
            <button className="primary" disabled={!online} onClick={refresh}>
              Retry
            </button>
          </>
        ) : typeof access === "string" ? (
          <>
            <Heading>
              {access === "expired"
                ? "Session expired"
                : failed
                  ? "Sign-in failed"
                  : connecting
                    ? "Connect your agent"
                    : "Your meal journal"}
            </Heading>
            {connecting ? (
              <p>Sign in to review the request. Your agent can only access your journal after you approve.</p>
            ) : (
              description
            )}
            {failed && (
              <Notice kind="bad">Sign-in was canceled or unavailable. Try again when you’re ready.</Notice>
            )}
            <button className="primary" disabled={!online} onClick={signIn}>
              Continue with {providerName()} <Icon name="arrow" />
            </button>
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
        {typeof access === "string" && access !== "loading" && (
          <a className="text-link" href="/privacy.html">
            Privacy
          </a>
        )}
      </div>
    </section>
  );
}
