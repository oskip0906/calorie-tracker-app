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
import { providerName } from "./Access.js";
import type { Theme } from "./appearance.js";
import { Icon } from "./Icon.js";

type Grant = {
  request_code: string;
  client_name: string;
  approved_at: string;
  expires_at: string;
  revoked_at: string | null;
};
type Pending = Pick<Grant, "request_code" | "client_name" | "expires_at">;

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
  busy: string;
  close: () => void;
  decide: (action: "cancel" | "approve") => void;
}) {
  const expired = Date.parse(pending.expires_at) <= now;
  return (
    <Modal
      title="Review agent access"
      cancel={close}
      busy={!!busy}
      actions={
        <>
          <ConfirmButton
            className="outline"
            disabled={!!busy || !online || expired}
            onClick={() => decide("cancel")}
          >
            Cancel request
          </ConfirmButton>
          <ConfirmButton
            className="primary"
            disabled={!!busy || !online || expired}
            onClick={() => decide("approve")}
          >
            {busy || "Allow for 24 hours"}
          </ConfirmButton>
        </>
      }
    >
      <div className="stack tight">
        <h3>{pending.client_name}</h3>
        <span className="small">Name supplied by the agent · Unverified</span>
        <strong className="code">{pending.request_code}</strong>
        <p>Match the entire code in your agent.</p>
        <p className="small">Request expires {stamp(pending.expires_at, zone)}</p>
        {expired && <p role="alert">Request expired. Ask your agent for a new code.</p>}
      </div>
      {!online && <Notice kind="warn">Reconnect to respond to this request.</Notice>}
      <hr className="rule" />
      <h3>For the next 24 hours, this agent can</h3>
      <ul className="steps">
        <li>Read your meal history</li>
        <li>Create meals you confirm in the agent</li>
        <li>Check whether a meal was saved</li>
      </ul>
      <p className="small">
        The agent can’t change your profile or edit or delete meals. You can revoke access at any time.
      </p>
    </Modal>
  );
}

export function Agents({
  db,
  zone,
  online,
  code,
}: {
  db: Client;
  zone: string;
  online: boolean;
  code: string;
}) {
  const [input, setInput] = useState(code);
  const [pending, setPending] = useState<Pending>();
  const [confirm, setConfirm] = useState<Grant>();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [listState, setListState] = useState<"loading" | "stale" | "ready">("loading");
  const stale = listState === "stale";
  const listing = listState === "loading";
  const sequence = useRef(0);
  const reviewedLink = useRef(false);
  const [codeError, setCodeError] = useState("");
  const [error, setError] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState("");
  const [now, setNow] = useState(Date.now());

  const list = useCallback(async () => {
    const id = ++sequence.current;
    setListState("loading");
    const r = await db.rpc("grants_list", {});
    if (id !== sequence.current) return;
    if (r.error) return setListState("stale");
    setNow(Date.now());
    setGrants(r.data.grants);
    setListState("ready");
  }, [db]);
  useEffect(() => {
    if (online) void list();
    else setListState("stale");
    return () => {
      sequence.current++;
    };
  }, [list, online]);
  useEffect(() => {
    const expiries = grants.filter((g) => !g.revoked_at).map((g) => Date.parse(g.expires_at));
    if (pending) expiries.push(Date.parse(pending.expires_at));
    const next = Math.min(...expiries.filter((expiry) => expiry > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.max(0, next - Date.now()));
    return () => clearTimeout(timer);
  }, [grants, pending, now]);

  function invalid(text: string) {
    setCodeError(text);
    focus("code");
  }
  function uncertain(text: string) {
    sequence.current++;
    setListState("stale");
    setError(text);
    focus("check-grants");
  }
  async function request(decision: "review" | "approve" | "cancel", value: string) {
    if (busy || !online) return;
    if (!/^[0-9A-F]{12}$/.test(value)) return invalid("Enter all 12 characters. Use only 0–9 and A–F.");
    if (pending && Date.parse(pending.expires_at) <= Date.now()) {
      setNow(Date.now());
      return;
    }
    setBusy("Checking request…");
    setCodeError("");
    setError("");
    setMessage("");
    const r = await db.rpc("connection_request", { decision, code: value });
    setBusy("");
    if (r.error || r.data.request_code !== value) {
      setPending(undefined);
      if ([400, 404, 409].includes(r.status)) {
        return invalid("Request unavailable, expired or already used. Ask your agent for a new code.");
      }
      if (r.status === 429) {
        const outcome = {
          review: "Couldn’t check this request.",
          approve: "Agent access wasn’t approved.",
          cancel: "The request wasn’t canceled.",
        };
        return invalid(`${outcome[decision]} ${limitAdvice} If the code expires, ask your agent for a new one.`);
      }
      if (decision === "review")
        return invalid("Couldn’t check this request. Try again while the code is valid.");
      return uncertain("The result is uncertain. Check agent access before requesting another code.");
    }
    if (decision === "review") {
      setNow(Date.now());
      setPending(r.data);
    } else {
      setPending(undefined);
      setInput("");
      setMessage(decision === "approve" ? "Agent access approved." : "Request canceled.");
      if (decision === "approve") await list();
      focus(decision === "approve" ? "check-grants" : "code");
    }
  }
  useEffect(() => {
    if (code && online && !reviewedLink.current) {
      reviewedLink.current = true;
      history.replaceState(history.state, "", "#agents");
      setInput(code);
      void request("review", code);
    }
  }, [code, online]);

  async function revoke() {
    if (!confirm || busy || !online) return;
    setBusy("Revoking…");
    setError("");
    setMessage("");
    const r = await db.rpc("revoke_access", { code: confirm.request_code });
    setBusy("");
    setConfirm(undefined);
    if (r.error) return uncertain("Revocation unconfirmed. Check agent access.");
    setMessage("Access revoked. Saved meals stay in your journal.");
    await list();
    focus("check-grants");
  }
  const locked = !!busy || !online;
  const sorted = [...grants].sort(
    (a, b) =>
      Number(!!a.revoked_at || Date.parse(a.expires_at) <= now) -
      Number(!!b.revoked_at || Date.parse(b.expires_at) <= now),
  );
  return (
    <>
      <Heading>Agents</Heading>
      {error && <Notice kind="bad">{error}</Notice>}
      <div role="status">
        {(busy || message) && <Notice kind={busy ? "" : "ok"}>{busy || message}</Notice>}
      </div>
      <div className="account">
        <form
          noValidate
          className="panel stack"
          onSubmit={(e) => {
            e.preventDefault();
            void request("review", input);
          }}
        >
          <h2>Pair an agent</h2>
          <ol className="steps">
            <li>Ask your agent for a pairing code.</li>
            <li>Enter the code within 5 minutes.</li>
            <li>Review the request before allowing access.</li>
          </ol>
          <label>
            Pairing code
            <input
              className="code"
              id="code"
              required
              spellCheck={false}
              autoComplete="off"
              autoCapitalize="characters"
              value={input}
              onChange={(e) => {
                setInput(e.target.value.replace(/\s/g, "").toUpperCase());
                setCodeError("");
              }}
              aria-invalid={!!codeError}
              aria-describedby={codeError ? "code-error" : "code-hint"}
            />
            <span className="small" id="code-hint">
              12 characters, using 0–9 and A–F
            </span>
          </label>
          {codeError && (
            <Notice kind="bad">
              <span id="code-error">{codeError}</span>
            </Notice>
          )}
          <div>
            <button id="review-code" className="primary" disabled={locked}>
              <Icon name="agents" /> Review request
            </button>
          </div>
        </form>
        <section className="panel stack" aria-busy={listing}>
          <div className="between">
            <h2>Agent access</h2>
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
          {listState === "ready" && !sorted.some((g) => !g.revoked_at && Date.parse(g.expires_at) > now) && (
            <p>No agents connected.</p>
          )}
          {sorted.map((g) => {
            const state = g.revoked_at
              ? "Revoked"
              : Date.parse(g.expires_at) <= now
                ? "Expired"
                : "Connected";
            return (
              <article className="record stack" key={g.request_code}>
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
                    {state === "Connected" ? "Expires" : "Original expiry"} {stamp(g.expires_at, zone)}
                  </p>
                  <p className="small">Request {g.request_code}</p>
                </div>
                {state === "Connected" && (
                  <div>
                    <button
                      className="danger-ink"
                      disabled={locked || stale || listing}
                      onClick={() => setConfirm(g)}
                      aria-label={`Revoke access for ${g.client_name}, request ${g.request_code}`}
                    >
                      Revoke access
                    </button>
                  </div>
                )}
              </article>
            );
          })}
          <p className="small">
            Each approval lasts 24 hours. Agent names are supplied by the agent and are unverified.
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
          close={() => {
            setPending(undefined);
            focus("review-code");
          }}
          decide={(decision) => void request(decision, pending.request_code)}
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
                {busy || "Revoke access"}
              </ConfirmButton>
            </>
          }
        >
          <div className="stack tight">
            <h3>{confirm.client_name}</h3>
            <p className="small">Approved {stamp(confirm.approved_at, zone)}</p>
            <p className="small">Request {confirm.request_code}</p>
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
      <div className="account">
        <section className="panel stack">
          <h2>Journal time</h2>
          <p className="muted">Your day starts at midnight in this time zone, even when you travel.</p>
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
        </section>
        <div className="stack">
          <section className="panel stack">
            <h2>Appearance</h2>
            <div className="options" role="group" aria-label="Theme">
              {(["system", "light", "dark"] as const).map((v) => (
                <button key={v} aria-pressed={theme === v} onClick={() => setTheme(v)}>
                  <Icon name={v === "system" ? "system" : v === "light" ? "noon" : "night"} />
                  {v[0]!.toUpperCase() + v.slice(1)}
                </button>
              ))}
            </div>
          </section>
          <section className="panel stack">
            <h2>Account</h2>
            <p>Signed in with {providerName()}</p>
            <p className="muted">
              Signing out leaves connected agents active until their access expires or you revoke it.
            </p>
            <div className="row">
              <button className="soft" onClick={agents}>
                <Icon name="agents" /> Manage agents
              </button>
              <button className="outline" disabled={!!busy || !online} onClick={() => setConfirm("leave")}>
                Sign out
              </button>
            </div>
          </section>
        </div>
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
