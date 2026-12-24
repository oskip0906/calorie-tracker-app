import { useState } from "react";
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

  if (access === "loading") {
    return (
      <section className="access access-loading">
        <div className="stack">
          <div className="sr">
            <Heading>Checking access…</Heading>
          </div>
          <div className="skeleton access-skel-title" aria-hidden="true" />
          <div className="skeleton access-skel-line" aria-hidden="true" />
          <div className="skeleton access-skel-btn" aria-hidden="true" />
          <p role="status" className="sr">
            Looking for your journal.
          </p>
        </div>
      </section>
    );
  }

  const showOverview = typeof access === "string" && (access === "login" || access === "expired");

  return (
    <section className={showOverview ? "access access-split" : "access access-single"}>
      <div className="access-panel stack">
        {access === "failed" ? (
          <>
            <div className="stack tight">
              <Heading>Journal unavailable</Heading>
              <p className="muted">We couldn’t reach your journal right now.</p>
            </div>
            <Notice kind="bad">Couldn’t check access. Check your connection and try again.</Notice>
            <div className="access-actions">
              <button className="primary" disabled={!online} onClick={refresh}>
                Retry
              </button>
            </div>
          </>
        ) : typeof access === "string" ? (
          <>
            <div className="stack tight">
              <Heading>
                {access === "expired"
                  ? "Session expired"
                  : failed
                    ? "Sign-in failed"
                    : connecting
                      ? "Connect agent"
                      : "Sign in"}
              </Heading>
              <p className="muted">
                {access === "expired"
                  ? "Your session ended. Sign in again to open your journal."
                  : connecting
                    ? "Sign in to review the request. Agents can only access your journal after you approve."
                    : "Open your private calorie journal and daily progress."}
              </p>
            </div>
            {failed && <Notice kind="bad">Sign-in was canceled or unavailable.</Notice>}
            <div className="access-actions">
              <button className="primary access-cta" disabled={!online} onClick={signIn}>
                Continue with {providerName()}
              </button>
            </div>
            <p className="small">
              We only store an anonymous account ID, never your name, email, or photo. No ads or tracking.
            </p>
          </>
        ) : (
          <>
            {access.denied ? (
              <>
                <div className="stack tight">
                  <Heading>Access denied</Heading>
                  <p className="muted">You don’t have access to this request.</p>
                </div>
                <div className="access-actions">
                  <button className="primary" disabled={locked} onClick={refresh}>
                    Return to journal
                  </button>
                </div>
              </>
            ) : full ? (
              <>
                <div className="stack tight">
                  <Heading>Calorie Tracker is full</Heading>
                  <p role="status" className="muted">
                    New journals are unavailable right now. If you already have one, sign out and use that
                    account.
                  </p>
                </div>
              </>
            ) : (
              <>
                <div className="stack tight">
                  <Heading>Time zone</Heading>
                  <p className="muted">
                    Used to group foods by local day and reset your daily goal at midnight.
                  </p>
                </div>
                <ZoneField
                  value={zone}
                  labeled={false}
                  change={(v) => {
                    setZone(v);
                    setZoneError("");
                  }}
                  error={zoneError}
                />
                <div className="access-actions">
                  <button className="primary access-cta" disabled={locked} onClick={() => void start(false)}>
                    Continue
                  </button>
                </div>
              </>
            )}
            {error && <Notice kind="bad">{error}</Notice>}
            <button className="outline" disabled={locked} onClick={() => void start(true)}>
              Sign out
            </button>
          </>
        )}
        {typeof access === "string" && (
          <a className="text-link" href="/privacy.html">
            Privacy
          </a>
        )}
      </div>

      {showOverview && (
        <aside className="access-overview stack" aria-label="About Calorie Tracker">
          <h2>A private daily food log</h2>
          <ul className="steps">
            <li>Log foods, portions and calories in one list.</li>
            <li>See what’s left of your daily goal and review the last seven days.</li>
            <li>Approve a chat agent to read your journal and add foods you confirm.</li>
          </ul>
        </aside>
      )}
    </section>
  );
}
