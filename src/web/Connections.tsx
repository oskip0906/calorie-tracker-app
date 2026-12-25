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
        <h3>{pending.client_name}</h3>
        <span className="small">Name supplied by the agent · Unverified</span>
        <p>Only allow access if you started this connection and recognize the return address.</p>
        <p className="destination" dir="ltr">
          {pending.redirect_uri}
        </p>
        <p className="small">Request expires {stamp(pending.expires_at, zone)}</p>
        {expired && <p role="alert">Request expired. Start again from your agent.</p>}
      </div>
      {!online && <Notice kind="warn">Reconnect to respond to this request.</Notice>}
      <hr className="rule" />
      {ongoing && <p>Access renews automatically and lasts until you revoke it.</p>}
      <h3>{ongoing ? "This agent can" : "For the next 24 hours, this agent can"}</h3>
      <ul className="steps">
        <li>Read your meal history and daily goal, if set</li>
        <li>Create meals you confirm in the agent</li>
        <li>Check whether a meal was saved</li>
      </ul>
      <p className="small">
        The agent can’t change your profile or edit or delete meals. You can revoke access at any time.
      </p>
    </Modal>
  );
}

function ConnectionGuide() {
  const linkField = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState("");
  const server = location.origin + "/mcp";
  const host = location.hostname.replace(/\.$/, "");
  const hosted =
    location.protocol === "https:" &&
    host.includes(".") &&
    !/\.(localhost|local)$/.test(host) &&
    !/^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\.[\d.]+$/.test(host);
  const claude =
    "https://claude.ai/customize/connectors?modal=add-custom-connector" +
    "&connectorName=Calorie%20Tracker&connectorUrl=" + encodeURIComponent(server);

  async function copyLink() {
    const field = linkField.current;
    if (!field) return;
    try {
      await navigator.clipboard.writeText(server);
      setFeedback(hosted ? "Link copied. Paste it in your agent’s MCP settings." : "Link copied for local use.");
    } catch {
      field.focus();
      field.select();
      setFeedback("Copy the selected link using your device’s Copy command.");
    }
  }

  return (
    <section className="guide stack">
      <div className="stack tight">
        <h2>Connect an agent</h2>
        {hosted ? (
          <>
            <a className="primary claude-setup" href={claude} target="_blank" rel="noopener noreferrer">
              Set up in Claude <Icon name="arrow" />
              <span className="sr"> (opens in a new tab)</span>
            </a>
            <p>
              Review the prefilled name and URL in Claude, then add the connector and choose <strong>Connect</strong>.
            </p>
            <p className="small">
              If prompted, choose <strong>OAuth</strong> and <strong>Register automatically (DCR)</strong>.
              If sign-in clears the form, use <strong>Calorie Tracker</strong> and the URL below.
            </p>
          </>
        ) : (
          <p className="muted">
            This address is for local testing. Open your journal at its public HTTPS address to set up
            Claude, ChatGPT or Gemini.
          </p>
        )}
      </div>
      <div className="stack tight">
        <h3>Manual setup</h3>
        <label htmlFor="mcp-link">{hosted ? "MCP server URL" : "Local MCP server URL"}</label>
        <div className="row connection-link">
          <input
            id="mcp-link"
            ref={linkField}
            readOnly
            value={server}
            onFocus={(e) => e.currentTarget.select()}
          />
          <button id="copy-link" className="outline" onClick={copyLink}>
            <Icon name="agents" /> Copy link
          </button>
        </div>
        <p className="small" role="status">{feedback}</p>
        <div className="agent-instructions">
          <details>
            <summary>ChatGPT <Icon name="down" /></summary>
            <p>
              On ChatGPT web, open{" "}
              <a href="https://chatgpt.com/plugins" target="_blank" rel="noopener noreferrer">
                Plugins<span className="sr"> (opens in a new tab)</span>
              </a>, select <strong>+</strong>, then
              {" "}<strong>Add custom MCP server</strong>. Name it Calorie Tracker, paste the URL under
              Connection and choose OAuth. Review the warning and select <strong>Create as a plugin</strong>.
            </p>
            <p className="small">Access varies by plan and workspace permissions.</p>
          </details>
          <details>
            <summary>Gemini <Icon name="down" /></summary>
            <p>
              Open{" "}
              <a href="https://gemini.google.com/apps" target="_blank" rel="noopener noreferrer">
                Gemini Connected Apps<span className="sr"> (opens in a new tab)</span>
              </a> on the web. Under <strong>Custom apps</strong>, add a custom app, paste the URL and choose
              {" "}<strong>Next</strong>.
            </p>
            <p className="small">
              For US users 18+ with a personal Google Account. Use Gemini in English with History on.
            </p>
          </details>
          <details>
            <summary>Other agents <Icon name="down" /></summary>
            <p>
              Use an agent that supports remote MCP with OAuth. In <strong>Tools</strong> or
              {" "}<strong>Connectors</strong>, add a custom remote MCP server and paste the URL.
            </p>
          </details>
        </div>
      </div>
      <p>
        Sign in with the same account you use for this journal. Check the return address before you approve access.
      </p>
      <hr className="rule" />
      <div className="stack tight">
        <h3>Log your first meal</h3>
        <p>There’s no universal keyword. Send a meal photo and try “Log this meal in Calorie Tracker”.</p>
        <p>Review the estimate, correct any details and confirm to save. Check <strong>Journal</strong> for the meal.</p>
        <p className="small">Photos stay in chat.</p>
      </div>
      <div className="stack tight">
        <h3>Ask for a report in chat</h3>
        <p className="prompt-quote">“What did I eat today? Show each portion and how close I am to my goal.”</p>
        <p className="prompt-quote">“Break down my last seven days by meal. Which day had the most calories?”</p>
        <p className="small">
          Reports use your journal’s time zone. Ask for a calendar week for Monday through Sunday.
          Reading a report doesn’t change your journal.
        </p>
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
  const hide = useCallback((key: string) => {
    revoked.add(key);
    setGrants((current) => current.filter((g) => connectionKey(g) !== key));
    setConfirm((g) => (g && connectionKey(g) === key ? undefined : g));
  }, [revoked]);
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
    setMessage("Access revoked. Saved meals stay in your journal.");
    await list();
    focus("check-grants");
  }
  const locked = !!busy || !online;
  const expired = (g: Grant) => g.expires_at !== null && Date.parse(g.expires_at) <= now;
  const sorted = [...grants].sort((a, b) => Number(expired(a)) - Number(expired(b)));
  return (
    <>
      <Heading
        right={
          <button
            className="manage-access"
            onClick={() => {
              const heading = document.getElementById("agent-access");
              heading?.focus();
              heading?.scrollIntoView();
            }}
          >
            Manage access <Icon name="down" />
          </button>
        }
      >
        Agents
      </Heading>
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
      <div role="status">{message && <Notice kind="ok">{message}</Notice>}</div>
      <div className="account agents-grid">
        <ConnectionGuide />
        <section className="grants stack" aria-busy={listing}>
          <div className="between">
            <h2 id="agent-access" tabIndex={-1}>Agent access</h2>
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
              {stale && "Check agent access"}
            </button>
          </div>
          {listing && <p className="small">Checking agent access…</p>}
          {stale && <p className="small">Agent access may be out of date. Check agent access to refresh.</p>}
          {listState === "ready" && sorted.every(expired) && (
            <p>No agents connected.</p>
          )}
          {sorted.map((g) => {
            const state = expired(g) ? "Expired" : "Connected";
            return (
              <article className="record stack" key={connectionKey(g)}>
                <div className="between">
                  <h3>{g.client_name}</h3>
                  <span className="flag">
                    {state === "Connected" && !stale && <Icon name="check" />}
                    {stale && "Last known · "}
                    {state}
                  </span>
                </div>
                <div className="stack tight">
                  <p className="small">Approved {stamp(g.approved_at, zone)}</p>
                  <p className="small">
                    {g.expires_at === null
                      ? "Access lasts until you revoke it."
                      : `${state === "Connected" ? "Expires" : "Original expiry"} ${stamp(g.expires_at, zone)}`}
                  </p>
                </div>
                {state === "Connected" && (
                  <div>
                    <button
                      className="danger-ink"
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
          <p className="small">
            Agent names are unverified. Check the approval time, then choose <strong>Revoke access</strong>{" "}
            and confirm to disconnect an agent. Your saved meals stay in place.
          </p>
        </section>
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
          <p>An action already in progress may finish. Meals already saved will stay in your journal.</p>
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
  agents,
}: {
  db: Client;
  zone: string;
  online: boolean;
  changeZone: (s: string) => void;
  theme: Theme;
  setTheme: (theme: Theme) => void;
  agents: () => void;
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
  return (
    <>
      <Heading>Settings</Heading>
      {error && <Notice kind="bad">{error}</Notice>}
      <div role="status">
        {(busy || message) && <Notice kind={busy ? "" : "ok"}>{busy || message}</Notice>}
      </div>
      <div className="account settings-list">
        <section className="setting-row">
          <div className="setting-meta stack tight">
            <h2>Journal time</h2>
            <p className="muted">Your day starts at midnight in this time zone, even when you travel.</p>
          </div>
          <div className="setting-control stack">
            <ZoneField
              value={nextZone}
              change={(v) => {
                setZone(v);
                setZoneError("");
              }}
              error={zoneError}
            />
            <div>
              <button
                className="primary"
                disabled={!!busy || !online || zone === nextZone}
                onClick={() => {
                  if (validZone(nextZone)) setConfirm("zone");
                  else {
                    setZoneError("Choose a valid IANA time zone.");
                    focus("zone");
                  }
                }}
              >
                Review change
              </button>
            </div>
          </div>
        </section>
        <section className="setting-row">
          <div className="setting-meta stack tight">
            <h2>Appearance</h2>
            <p className="muted">Match your device or choose a fixed theme.</p>
          </div>
          <div className="setting-control">
            <div className="options" role="group" aria-label="Theme">
              {(["system", "light", "dark"] as const).map((v) => (
                <button key={v} aria-pressed={theme === v} onClick={() => setTheme(v)}>
                  <Icon name={v === "system" ? "system" : v === "light" ? "noon" : "night"} />
                  {v[0]!.toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
          </div>
        </section>
        <section className="setting-row">
          <div className="setting-meta stack tight">
            <h2>Account</h2>
            <p>Signed in with {providerName()}</p>
            <p className="muted">
              Signing out leaves connected agents active. Go to Agents to revoke access.
            </p>
          </div>
          <div className="setting-control">
            <div className="row account-actions">
              <button className="soft" onClick={agents}>
                <Icon name="agents" /> Manage agents
              </button>
              <button className="outline" disabled={!!busy || !online} onClick={() => setConfirm("leave")}>
                Sign out
              </button>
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
                className={confirm === "zone" ? "primary" : "danger"}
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
              <p>
                Entries may move to a different day and totals may change. The moment you ate each meal stays
                the same.
              </p>
            </>
          ) : (
            <p>Sign in again to open your history. Connected agents remain active.</p>
          )}
        </Modal>
      )}
    </>
  );
}
