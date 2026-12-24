import { useCallback, useEffect, useRef, useState } from "react";
import {
  ConfirmButton,
  focus,
  Heading,
  limitAdvice,
  Modal,
  Notice,
  stamp,
  validZone,
  ZoneField,
  type Client,
} from "./ui.js";
import { clearAuthorization, providerName } from "./Access.js";
import type { Theme } from "./appearance.js";
import { Icon } from "./Icon.js";

type Decision = "approve" | "approve_ongoing" | "cancel";
type AgentAction = "" | Decision | "revoke";
type Grant = {
  id: string;
  connection_id: string;
  client_name: string;
  approved_at: string;
  expires_at: string | null;
  revoked_at: string | null;
};
type Pending = { client_name: string; expires_at: string; redirect_uri: string; ongoing: boolean };
const connectionKey = (g: Grant) => g.connection_id ?? g.id;

export function Consent({
  pending,
  zone,
  now,
  online,
  busy,
  close,
  decide,
}: {
  pending: Pending;
  zone: string;
  now: number;
  online: boolean;
  busy: AgentAction;
  close: () => void;
  decide: (action: Decision) => void;
}) {
  const expired = Date.parse(pending.expires_at) <= now;
  const ongoing = pending.ongoing === true;
  const approve = ongoing ? "approve_ongoing" : "approve";
  return (
    <Modal
      title="Review agent access"
      cancel={close}
      busy={!!busy}
      actions={
        <>
          <ConfirmButton
            className="outline"
            disabled={!!busy || (!online && !expired)}
            onClick={() => (expired ? close() : decide("cancel"))}
          >
            {expired ? "Close" : busy === "cancel" ? "Canceling…" : "Cancel request"}
          </ConfirmButton>
          <ConfirmButton
            className="primary"
            disabled={!!busy || !online || expired}
            onClick={() => decide(approve)}
          >
            {busy === approve ? "Connecting…" : ongoing ? "Allow until revoked" : "Allow for 24 hours"}
          </ConfirmButton>
        </>
      }
    >
      <div className="stack tight">
        <div className="between">
          <h3>{pending.client_name}</h3>
          <span className="small">Unverified name</span>
        </div>
        <p className="small">
          Only allow access if you started this connection and recognize the return address.
        </p>
        <p className="destination" dir="ltr">
          {pending.redirect_uri}
        </p>
        {expired && <p role="alert" className="correction">Request expired. Start again from your agent.</p>}
      </div>
      {!online && <Notice kind="warn">Reconnect to respond to this request.</Notice>}
      <dl className="terms">
        <div>
          <dt>Request expires</dt>
          <dd>{stamp(pending.expires_at, zone, true)}</dd>
        </div>
        <div>
          <dt>Access lasts</dt>
          <dd>
            {ongoing
              ? "Until you revoke it. Access renews automatically."
              : "24 hours after you approve."}
          </dd>
        </div>
      </dl>
      <div className="stack tight">
        <h3>This agent can</h3>
        <ul className="steps">
          <li>Read your meal history and daily goal, if set</li>
          <li>Create meals you confirm in the agent</li>
          <li>Check whether a meal was saved</li>
        </ul>
      </div>
      <p className="small">
        Can’t change your profile or edit or delete entries. Revoke access at any time.
      </p>
    </Modal>
  );
}

function ConnectionGuide() {
  const linkField = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState("");
  const [copied, setCopied] = useState(false);
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(location.hostname);

  async function copyLink() {
    const field = linkField.current;
    if (!field) return;
    try {
      await navigator.clipboard.writeText(field.value);
      setCopied(true);
      setFeedback("Link copied.");
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      setCopied(false);
      field.focus();
      field.select();
      try {
        field.setSelectionRange(0, field.value.length);
      } catch {
        // Fallback when setSelectionRange is unavailable.
      }
      setFeedback("Copy the selected link.");
    }
  }

  return (
    <section className="guide stack">
      <div className="stack tight">
        <h2>Connect an agent</h2>
        <p className="small">
          Add as a custom remote MCP server with OAuth in your chat assistant, then sign in with this
          account to approve.
        </p>
      </div>
      <div className="stack tight">
        <label htmlFor="mcp-link">MCP server URL</label>
        <div className="row connection-link">
          <input
            id="mcp-link"
            ref={linkField}
            readOnly
            value={location.origin + "/mcp"}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button id="copy-link" className="primary" onClick={copyLink}>
            {copied ? "Copied" : "Copy link"}
          </button>
        </div>
        {local && (
          <p className="small">This is a local address. Only agents running on this computer can reach it.</p>
        )}
        <p className="small copy-status" role="status">
          {feedback}
        </p>
      </div>
      <div className="guide-permissions stack tight">
        <h3>What approved agents can do</h3>
        <ul className="steps">
          <li>Read your food history and daily goal</li>
          <li>Add entries only after you confirm them</li>
          <li>Never edit, delete, or change account settings</li>
        </ul>
      </div>
    </section>
  );
}

export function Agents({
  db,
  zone,
  online,
  ticket,
}: {
  db: Client;
  zone: string;
  online: boolean;
  ticket: string;
}) {
  const closed = useRef(false);
  const [pending, setPending] = useState<Pending>();
  const [confirm, setConfirm] = useState<Grant>();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [listState, setListState] = useState<"loading" | "stale" | "ready">("loading");
  const stale = listState === "stale";
  const listing = listState === "loading";
  const sequence = useRef(0);
  const revoked = db.revokedConnections;
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState<AgentAction>("");
  const [now, setNow] = useState(Date.now());

  const list = useCallback(async () => {
    const id = ++sequence.current;
    setListState("loading");
    const r = await db.rpc("grants_list", {});
    if (id !== sequence.current) return;
    if (r.error) return setListState("stale");
    setNow(Date.now());
    for (const row of r.data.grants) if (row.revoked_at) revoked.add(connectionKey(row));
    const visible = r.data.grants.filter((g) => !revoked.has(connectionKey(g)));
    setGrants(visible);
    setConfirm((g) => g && visible.find((row) => connectionKey(row) === connectionKey(g)));
    setListState("ready");
  }, [db, revoked]);
  useEffect(() => {
    if (online) void list();
    else setListState("stale");
    return () => {
      sequence.current++;
    };
  }, [list, online]);
  const hide = useCallback(
    (key: string) => {
      revoked.add(key);
      setGrants((current) => current.filter((g) => connectionKey(g) !== key));
      setConfirm((g) => (g && connectionKey(g) === key ? undefined : g));
    },
    [revoked],
  );
  useEffect(() => {
    function receive(event: StorageEvent) {
      if (event.key === "calorie-revoke" && event.newValue) hide(event.newValue);
    }
    window.addEventListener("storage", receive);
    return () => window.removeEventListener("storage", receive);
  }, [hide]);
  useEffect(() => {
    const expiries = grants.flatMap((g) => (g.expires_at ? [Date.parse(g.expires_at)] : []));
    if (pending) expiries.push(Date.parse(pending.expires_at));
    const next = Math.min(...expiries.filter((expiry) => expiry > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647, Math.max(0, next - Date.now())));
    return () => clearTimeout(timer);
  }, [grants, pending, now]);

  function uncertain(text: string) {
    sequence.current++;
    setListState("stale");
    setError(text);
  }
  function dismissError() {
    setError("");
    focus(stale && online ? "check-grants" : "copy-link");
  }
  useEffect(() => {
    if (!ticket || !online || pending || closed.current) return;
    let current = true;
    void db.rpc("consent_review", { ticket }).then((reply) => {
      if (!current || closed.current) return;
      if (reply.error) {
        closed.current = true;
        clearAuthorization();
        setError("Couldn’t open this request. Start again from your agent.");
        return;
      }
      setNow(Date.now());
      setPending(reply.data);
    });
    return () => {
      current = false;
    };
  }, [ticket, online, db, pending]);

  useEffect(() => {
    if (pending && Date.parse(pending.expires_at) <= now) clearAuthorization();
  }, [pending, now]);

  function closeRequest() {
    closed.current = true;
    clearAuthorization();
    setPending(undefined);
    focus("copy-link");
  }

  async function decide(decision: Decision) {
    if (busy || !pending || !online) return;
    if (Date.parse(pending.expires_at) <= Date.now()) return closeRequest();
    setBusy(decision);
    setError("");
    const result = await db.rpc("consent_decide", { ticket, decision });
    setBusy("");
    closeRequest();
    if (result.status === 429) {
      return setError(`Access wasn’t granted. ${limitAdvice} Start again from your agent.`);
    }
    if (result.error)
      return uncertain("Couldn’t confirm the result. Check agent access before reconnecting.");
    location.assign(result.data.redirect_uri);
  }

  async function revoke() {
    if (!confirm || busy || !online) return;
    setBusy("revoke");
    setError("");
    setMessage("");
    const r = await db.rpc("revoke_access", { id: confirm.id });
    setBusy("");
    setConfirm(undefined);
    if (!r.data?.ok) return uncertain("Revocation unconfirmed. Check agent access.");
    hide(connectionKey(confirm));
    try {
      // Notify other tabs with the opaque row key only, never a revoke handle.
      if (confirm.connection_id) {
        localStorage.setItem("calorie-revoke", confirm.connection_id);
        localStorage.removeItem("calorie-revoke");
      }
    } catch {
      // With storage disabled, other tabs see the change on the next list read.
    }
    setMessage("Access revoked. Saved entries stay in your journal.");
    await list();
    focus("check-grants");
  }

  const locked = !!busy || !online;
  const expired = (g: Grant) => g.expires_at !== null && Date.parse(g.expires_at) <= now;
  const sorted = [...grants].sort((a, b) => Number(expired(a)) - Number(expired(b)));

  return (
    <>
      <div className="page-head">
        <div className="stack tight">
          <Heading>Agents</Heading>
          <p className="small">Manage chat assistants connected to your journal over MCP.</p>
        </div>
        <button
          id="check-grants"
          className={stale ? "outline" : "icon"}
          disabled={locked || listing}
          aria-label="Check agent access"
          title="Check agent access"
          onClick={() => {
            setError("");
            void list();
          }}
        >
          <Icon name="refresh" />
          {stale && "Retry"}
        </button>
      </div>
      {error && (
        <Modal
          title="Agent access"
          cancel={dismissError}
          actions={
            <>
              <button type="button" data-first className="outline" onClick={dismissError}>
                Close
              </button>
              {stale && online && (
                <button
                  type="button"
                  className="primary"
                  onClick={() => {
                    dismissError();
                    void list().then(() => focus("check-grants"));
                  }}
                >
                  Check agent access
                </button>
              )}
            </>
          }
        >
          <Notice kind="bad">{error}</Notice>
        </Modal>
      )}
      <div className="account agents-layout">
        <section className="grants stack" aria-busy={listing}>
          <h2>Connected agents</h2>
          <div role="status" className={message ? undefined : "sr"}>
            {message && <Notice kind="ok">{message}</Notice>}
          </div>
          {listing && !sorted.length && (
            <div className="stack tight" aria-hidden="true">
              <div className="skeleton" />
            </div>
          )}
          {listing && <p className="small sr">Checking…</p>}
          {stale && <Notice kind="warn">Couldn’t refresh agent access.</Notice>}
          {listState === "ready" && sorted.every(expired) && (
            <p className="empty-inline muted">No agents connected.</p>
          )}
          {sorted.length > 0 && (
            <div className="records">
              {sorted.map((g) => {
                const state = expired(g) ? "Expired" : "Connected";
                return (
                  <article className="record" key={connectionKey(g)}>
                    <div className="record-info stack tight">
                      <div className="record-title">
                        <h3>{g.client_name}</h3>
                        <span className={state === "Expired" ? "flag expired" : "flag"}>
                          {stale && "Last known · "}
                          {state}
                        </span>
                      </div>
                      <p className="small">Approved {stamp(g.approved_at, zone)}</p>
                      <p className="small">
                        {g.expires_at === null
                          ? "Access lasts until you revoke it."
                          : `${state === "Connected" ? "Expires" : "Expired"} ${stamp(g.expires_at, zone)}`}
                      </p>
                    </div>
                    {state === "Connected" && (
                      <div className="record-action">
                        <button
                          className="outline danger-ink"
                          disabled={locked || stale || listing}
                          onClick={() => setConfirm(g)}
                          aria-label={`Revoke access for ${g.client_name}, approved ${stamp(g.approved_at, zone)}`}
                        >
                          Revoke access
                        </button>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
          {sorted.length > 0 && (
            <p className="small">Agent names are unverified. Check approval times before revoking.</p>
          )}
        </section>
        <ConnectionGuide />
      </div>
      {pending && (
        <Consent
          pending={pending}
          zone={zone}
          now={now}
          online={online}
          busy={busy}
          close={closeRequest}
          decide={decide}
        />
      )}
      {confirm && (
        <Modal
          title="Revoke access?"
          cancel={() => setConfirm(undefined)}
          busy={!!busy}
          actions={
            <>
              <button
                type="button"
                data-first
                className="outline"
                disabled={!!busy}
                onClick={() => setConfirm(undefined)}
              >
                Keep connected
              </button>
              <ConfirmButton className="danger" disabled={locked} onClick={revoke}>
                {busy ? "Revoking…" : "Revoke access"}
              </ConfirmButton>
            </>
          }
        >
          <div className="stack tight">
            <h3>{confirm.client_name}</h3>
            <p className="small">Approved {stamp(confirm.approved_at, zone)}</p>
          </div>
          <p>An action already in progress may finish. Entries already saved will stay in your journal.</p>
        </Modal>
      )}
    </>
  );
}

export function Settings({
  db,
  zone,
  online,
  changeZone,
  theme,
  setTheme,
}: {
  db: Client;
  zone: string;
  online: boolean;
  changeZone: (s: string) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
}) {
  const [nextZone, setZone] = useState(zone);
  const [confirm, setConfirm] = useState<"zone" | "leave" | null>(null);
  const [error, setError] = useState("");
  const [zoneError, setZoneError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => setZone(zone), [zone]);
  async function apply() {
    if (busy || !online) return;
    setBusy(confirm === "zone" ? "Updating…" : "Signing out…");
    setError("");
    setMessage("");
    try {
      if (confirm === "zone") {
        const r = await db.rpc("profile_set", { timezone: nextZone });
        if (r.status === 429) return setError(`Your time zone wasn’t changed. ${limitAdvice}`);
        if (r.error) throw Error();
        const profile = await db.rpc("profile_get", {});
        if (profile.error || !profile.data.timezone) throw Error();
        changeZone(profile.data.timezone);
        setZone(profile.data.timezone);
        setMessage("Time zone updated.");
        focus("zone");
      } else await db.logout();
    } catch {
      setError(
        confirm === "zone"
          ? "Could not confirm the time zone update. Reload and check your settings."
          : "Could not sign out. Please retry.",
      );
    } finally {
      setBusy("");
      setConfirm(null);
    }
  }
  const zoneChanged = zone !== nextZone;

  return (
    <>
      <div className="page-head">
        <div className="stack tight">
          <Heading>Settings</Heading>
          <p className="small">Preferences for your journal, appearance, and account.</p>
        </div>
      </div>
      {error && <Notice kind="bad">{error}</Notice>}
      <div role="status">
        {(busy || message) && <Notice kind={busy ? "" : "ok"}>{busy || message}</Notice>}
      </div>
      <div className="account settings-list">
        <section className="setting-row">
          <div className="stack tight">
            <label htmlFor="zone" className="setting-label">
              Time zone
            </label>
            <p className="small">Groups foods by local day and resets your daily goal at midnight.</p>
          </div>
          <div className="setting-control zone-inline">
            <ZoneField
              value={nextZone}
              labeled={false}
              change={(v) => {
                setZone(v);
                setZoneError("");
              }}
              error={zoneError}
            />
            <button
              className={zoneChanged ? "primary" : "outline"}
              disabled={!!busy || !online || !zoneChanged}
              onClick={() => {
                if (validZone(nextZone)) setConfirm("zone");
                else {
                  setZoneError("Choose a valid time zone from the list.");
                  focus("zone");
                }
              }}
            >
              Change
            </button>
          </div>
        </section>
        <section className="setting-row">
          <div className="stack tight">
            <h2>Appearance</h2>
            <p className="small">Choose how Calorie Tracker looks on this device.</p>
          </div>
          <div className="setting-control">
            <div className="options" role="group" aria-label="Theme">
              {(
                [
                  ["system", "System"],
                  ["light", "Light"],
                  ["dark", "Dark"],
                ] as const
              ).map(([v, text]) => (
                <button key={v} aria-pressed={theme === v} onClick={() => setTheme(v)}>
                  {text}
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className="setting-row">
          <div className="stack tight">
            <h2>Account</h2>
            <p className="small">Signed in with {providerName()}. Only your account ID is stored.</p>
          </div>
          <div className="setting-control">
            <div className="row account-actions">
              <button className="outline" disabled={!!busy || !online} onClick={() => setConfirm("leave")}>
                Sign out
              </button>
              <a className="text-link" href="/privacy.html">
                Privacy
              </a>
            </div>
          </div>
        </section>
      </div>
      {confirm && (
        <Modal
          title={confirm === "zone" ? "Change time zone?" : "Sign out?"}
          cancel={() => setConfirm(null)}
          busy={!!busy}
          actions={
            <>
              <button
                type="button"
                data-first
                className="outline"
                disabled={!!busy}
                onClick={() => setConfirm(null)}
              >
                Cancel
              </button>
              <ConfirmButton
                className="primary"
                disabled={!!busy || !online}
                onClick={apply}
              >
                {busy || (confirm === "zone" ? "Change time zone" : "Sign out")}
              </ConfirmButton>
            </>
          }
        >
          {confirm === "zone" ? (
            <>
              <p>
                {zone} → <b>{nextZone}</b>
              </p>
              <p>Logged foods may move to another day and totals may change.</p>
            </>
          ) : (
            <p>Connected agents remain active.</p>
          )}
        </Modal>
      )}
    </>
  );
}
