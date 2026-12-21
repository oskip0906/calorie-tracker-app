import { useCallback, useEffect, useState } from "react";
import type { User } from "@supabase/supabase-js";
import { timestamp } from "../shared/meal.js";
import { Email } from "./Access.js";
import { focus, Heading, Modal, Notice, validZone, warning, ZoneField, type Client } from "./ui.js";

type Grant = {
  request_code: string;
  client_name: string;
  approved_at: string;
  expires_at: string;
  revoked_at: string | null;
};
function ClientName({ grant }: { grant: Grant }) {
  return (
    <div>
      <h3>{grant.client_name}</h3>
      <small>Name supplied by client · unverified</small>
    </div>
  );
}
export function Connections({
  db,
  user,
  zone,
  online,
  code,
  refresh,
  changeZone,
}: {
  db: Client;
  user: User;
  zone: string;
  online: boolean;
  code: string;
  refresh: () => void;
  changeZone: (s: string) => void;
}) {
  const [link, setLink] = useState(false);
  const [confirm, setConfirm] = useState<"zone" | "leave" | Grant | null>(null);
  const [nextZone, setZone] = useState(zone);
  const [input, setInput] = useState(code);
  const [pending, setPending] = useState<Grant>();
  const [grants, setGrants] = useState<Grant[]>([]);
  const [error, setError] = useState(""),
    [message, notify] = useState(""),
    [busy, setBusy] = useState("");
  const [now, setNow] = useState(Date.now());
  const list = useCallback(async () => {
    const r = await db
      .from("agent_grants")
      .select("request_code,client_name,approved_at,expires_at,revoked_at")
      .order("approved_at", { ascending: false });
    if (r.error) {
      setError("Could not check connection status.");
      return;
    }
    setGrants(r.data);
  }, [db]);
  useEffect(() => {
    if (online) void list();
    const timer = setInterval(() => setNow(Date.now()), 10000);
    return () => clearInterval(timer);
  }, [list, online]);
  async function act(label: string, action: () => Promise<void>, failure: string) {
    if (busy || !online) return;
    setBusy(label);
    notify("");
    setError("");
    try {
      await action();
    } catch {
      setError(failure);
    } finally {
      setBusy("");
      setConfirm(null);
    }
  }
  function request(decision: string, value: string) {
    void act(
      "Checking connection…",
      async () => {
        const r = await db.rpc("connection_request", { decision, code: value });
        if (r.error) {
          setPending(undefined);
          throw r.error;
        }
        if (decision === "review") setPending(r.data);
        else {
          setPending(undefined);
          setInput("");
          notify(
            decision === "approve"
              ? "Connected. Expires " + timestamp(r.data.expires_at, zone)
              : "Request canceled.",
          );
          await list();
        }
      },
      "Request unavailable, expired or already used. Check connection status before requesting another code.",
    );
  }
  useEffect(() => {
    if (code && online) {
      setInput(code);
      request("review", code);
    }
  }, [code, online]);
  const locked = !!busy || !online;
  function apply() {
    if (confirm === "zone") {
      void act(
        "Updating…",
        async () => {
          const r = await db
            .from("profiles")
            .update({ timezone: nextZone })
            .eq("user_id", user.id)
            .select()
            .single();
          if (r.error) throw r.error;
          changeZone(nextZone);
          notify("Time zone updated.");
        },
        "Could not update. Choose a valid time zone and retry.",
      );
    } else if (confirm === "leave") {
      void act(
        "Signing out…",
        async () => {
          const { error } = await db.auth.signOut({ scope: "local" });
          if (error) throw error;
        },
        "Could not sign out. Please retry.",
      );
    } else if (confirm) {
      void act(
        "Revoking…",
        async () => {
          const r = await db.rpc("revoke_access", { code: confirm.request_code });
          if (!r.data || r.error) throw Error();
          notify("Revoked. Saved entries stay in your history.");
          await list();
          focus("check-grants");
        },
        "Revocation unconfirmed. Check connection status.",
      );
    }
  }
  return (
    <>
      <Heading>Connections</Heading>
      {error && <Notice kind="bad">{error}</Notice>}
      <div role="status">
        {(busy || message) && <Notice kind={busy ? "" : "ok"}>{busy || message}</Notice>}
      </div>
      <div className="cols">
        <section className="card">
          <h2>Your account</h2>
          {user.email_confirmed_at ? (
            <>
              <span className="chip ok">Email verified</span>
              <p>{user.email}</p>
              <small>Use the same email on your other devices.</small>
            </>
          ) : link ? (
            <Email db={db} online={online} owner={user.id} cancel={() => setLink(false)} verified={refresh} />
          ) : (
            <>
              <p>Guest history</p>
              <button
                disabled={locked}
                className="primary"
                onClick={() => {
                  setLink(true);
                  focus("email");
                }}
              >
                Link email
              </button>
            </>
          )}
          <div className="line">
            <ZoneField value={nextZone} change={setZone} />
          </div>
          <button
            className="outline"
            disabled={locked || zone === nextZone}
            onClick={() =>
              validZone(nextZone) ? setConfirm("zone") : setError("Choose a valid IANA time zone.")
            }
          >
            Change time zone
          </button>
          <button disabled={locked} onClick={() => setConfirm("leave")}>
            Sign out
          </button>
        </section>
        <section className="stack">
          <h2>MCP agents</h2>
          {pending ? (
            <div className="card">
              <h3>Review request</h3>
              <ClientName grant={pending} />
              <b>Request ID · {pending.request_code}</b>
              <p>Approve only if the entire ID matches the request in your agent.</p>
              <small>Request expires {timestamp(pending.expires_at, zone)}</small>
              <h3>Allow for 24 hours</h3>
              <ul>
                <li>Read your meal history</li>
                <li>Create meals you confirm</li>
                <li>Check operation status</li>
              </ul>
              <small>Only you can edit or delete meals in the browser.</small>
              <button
                disabled={locked || Date.parse(pending.expires_at) <= now}
                className="primary"
                onClick={() => request("approve", pending.request_code)}
              >
                Approve
              </button>
              <button
                disabled={locked}
                className="outline"
                onClick={() => request("cancel", pending.request_code)}
              >
                Cancel request
              </button>
            </div>
          ) : (
            <form
              className="card"
              onSubmit={(e) => {
                e.preventDefault();
                request("review", input.trim().toUpperCase());
              }}
            >
              <h3>Connect an MCP agent</h3>
              <p>Start a connection in your agent, then enter its code here.</p>
              <label className="label">
                Request code
                <input required value={input} onChange={(e) => setInput(e.target.value)} />
              </label>
              <button className="primary" disabled={locked}>
                Review request
              </button>
            </form>
          )}
          <button
            id="check-grants"
            className="outline"
            disabled={locked}
            onClick={() => void act("Checking connection…", list, "Could not check connection status.")}
          >
            Check connection status
          </button>
          {grants.map((g) => {
            const state = g.revoked_at
              ? "Revoked"
              : Date.parse(g.expires_at) <= now
                ? "Expired"
                : "Connected";
            return (
              <article key={g.request_code} className="card">
                <span className={"chip " + (state === "Connected" ? "ok" : "warn")}>{state}</span>
                <ClientName grant={g} />
                <p className="sub">
                  Connected {timestamp(g.approved_at, zone)}
                  <br />
                  Expires {timestamp(g.expires_at, zone)}
                </p>
                {state === "Connected" && (
                  <button disabled={locked} className="outline" onClick={() => setConfirm(g)}>
                    Revoke access
                  </button>
                )}
              </article>
            );
          })}
          <small>Each grant is independent. Revoking one agent keeps your other connections intact.</small>
        </section>
      </div>
      {confirm && (
        <Modal
          title={
            confirm === "zone" ? "Change time zone?" : confirm === "leave" ? "Sign out?" : "Revoke access?"
          }
          cancel={() => setConfirm(null)}
          busy={!!busy}
        >
          {confirm === "zone" ? (
            <p>Use {nextZone} on all devices. Entries may move to a different day.</p>
          ) : confirm === "leave" ? (
            <p>{user.email_confirmed_at ? "Use your email to open this history again." : warning}</p>
          ) : (
            <>
              <ClientName grant={confirm} />
              <p>Connected {timestamp(confirm.approved_at, zone)}</p>
              <p>An action already in progress may finish. Saved entries will stay in your history.</p>
            </>
          )}
          <button disabled={!!busy} className="outline" onClick={() => setConfirm(null)}>
            {typeof confirm === "string" ? "Cancel" : "Keep connected"}
          </button>
          <button disabled={locked} className={confirm === "zone" ? "primary" : "danger"} onClick={apply}>
            {busy ||
              (confirm === "zone" ? "Confirm change" : confirm === "leave" ? "Sign out" : "Revoke access")}
          </button>
        </Modal>
      )}
    </>
  );
}
