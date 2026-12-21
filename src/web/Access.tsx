import { useEffect, useState } from "react";
import { focus, Heading, Notice, validZone, warning, ZoneField, type Client } from "./ui.js";

type Props = { db: Client; online: boolean };
export function Email({
  db,
  online,
  owner,
  cancel,
  verified,
}: { owner?: string; cancel: () => void; verified: () => void } & Props) {
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [wait, setWait] = useState(false);
  useEffect(() => {
    if (wait) {
      const timer = setTimeout(() => setWait(false), 2000);
      return () => clearTimeout(timer);
    }
  }, [wait]);
  async function submit(verify: boolean) {
    if (busy || !online) return;
    setBusy(true);
    setError("");
    try {
      if (verify) {
        const result = await db.auth.verifyOtp({
          email,
          token: code,
          type: owner ? "email_change" : "email",
        });
        if (
          result.error ||
          !result.data.user ||
          (owner && result.data.user.id !== owner) ||
          !result.data.user.email_confirmed_at
        )
          throw Error();
        verified();
      } else {
        const { error } = owner
          ? await db.auth.updateUser({ email })
          : await db.auth.signInWithOtp({ email, options: { shouldCreateUser: false } });
        if (error) {
          if (owner && ["email_exists", "user_already_exists"].includes(error.code ?? "")) {
            setError(
              "Email already linked. Use another address or sign out to open that history. Your histories won't merge.",
            );
            return;
          }
          throw error;
        }
        setSent(true);
        setWait(true);
        setCode("");
        focus("code");
      }
    } catch {
      setError(
        verify
          ? "Code invalid or expired. Try again or request another code."
          : "Could not send a code. Check the email and try again.",
      );
      focus(verify ? "code" : "email");
    } finally {
      setBusy(false);
    }
  }
  return (
    <form
      className="form"
      onSubmit={(e) => {
        e.preventDefault();
        void submit(sent);
      }}
    >
      {error && <Notice kind="bad">{error}</Notice>}
      {sent ? (
        <>
          <p>Enter the six-digit code sent to {email}.</p>
          <label className="label">
            Verification code
            <input
              id="code"
              inputMode="numeric"
              autoComplete="one-time-code"
              pattern="[0-9]{6}"
              maxLength={6}
              required
              value={code}
              onChange={(e) => setCode(e.target.value)}
            />
          </label>
        </>
      ) : (
        <label className="label">
          Email
          <input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
        </label>
      )}
      <button className="primary" disabled={!online || busy}>
        {busy ? "Checking…" : sent ? "Verify code" : "Send code"}
      </button>
      {sent && (
        <button type="button" disabled={busy || wait || !online} onClick={() => void submit(false)}>
          Resend code
        </button>
      )}
      <button type="button" className="outline" disabled={busy} onClick={cancel}>
        Cancel
      </button>
    </form>
  );
}
export function Start({
  db,
  online,
  guest,
  lost,
  refresh,
}: { guest: boolean; lost: boolean; refresh: () => void } & Props) {
  const [view, setView] = useState(guest ? "guest" : "start");
  const [zone, setZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  useEffect(() => focus("heading"), [view]);
  async function start() {
    if (!validZone(zone)) {
      setError("Choose a valid time zone from the list.");
      return;
    }
    if (!online || busy) return;
    setBusy(true);
    setError("");
    try {
      await navigator.locks.request("start-history", async () => {
        const current = await db.auth.getSession();
        if (current.error) throw current.error;
        if (!current.data.session) {
          const { error } = await db.auth.signInAnonymously();
          if (error) throw error;
        }
        const { error } = await db.from("profiles").insert({ timezone: zone });
        if (error && error.code !== "23505") throw error;
        refresh();
      });
    } catch {
      setError("Could not start. Check the time zone and connection, then retry.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="flow">
      <Heading>
        {view === "start"
          ? "Your meal history"
          : view === "guest"
            ? "Start a new history"
            : "Open existing history"}
      </Heading>
      <section className="card">
        {view === "start" ? (
          <>
            {lost && (
              <Notice kind="warn">
                Session ended. Sign in again with your linked email. An unlinked guest history may be lost.
              </Notice>
            )}
            <p>Open one private history across devices.</p>
            <button className="primary" onClick={() => setView("guest")}>
              Start a new history
            </button>
            <button className="outline" onClick={() => setView("open")}>
              Open existing history
            </button>
          </>
        ) : view === "guest" ? (
          <>
            <Notice kind="warn">
              <strong>You could lose access permanently</strong>
              {warning}
            </Notice>
            <ZoneField value={zone} change={setZone} />
            {error && <Notice kind="bad">{error}</Notice>}
            <button className="primary" disabled={busy || !online} onClick={() => void start()}>
              {busy ? "Starting…" : "Confirm zone and start"}
            </button>
            {!guest && (
              <button className="outline" disabled={busy} onClick={() => setView("start")}>
                Cancel
              </button>
            )}
          </>
        ) : (
          <Email db={db} online={online} cancel={() => setView("start")} verified={refresh} />
        )}
      </section>
    </div>
  );
}
