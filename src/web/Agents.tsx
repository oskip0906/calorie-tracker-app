import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge } from "@/components/teddyui/badge";
import { Button, ButtonLink } from "@/components/teddyui/button";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/teddyui/collapsible";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/teddyui/dialog";
import { Empty, EmptyMedia, EmptyTitle } from "@/components/teddyui/empty";
import { Field, FieldLabel } from "@/components/teddyui/field";
import { Icon } from "@/components/teddyui/icon";
import { Input } from "@/components/teddyui/input";
import { Item, ItemContent, ItemDescription, ItemGroup, ItemTitle } from "@/components/teddyui/item";
import { Skeleton } from "@/components/teddyui/skeleton";
import { Code, Heading, Link, Text } from "@/components/teddyui/text";
import { toast } from "@/components/teddyui/toast";
import { clearAuthorization } from "./authorization.js";
import { limitAdvice, stamp } from "./format.js";
import { Confirm, ConfirmButton, focus, IconButton, Notice, PageHead, PageTitle, type Client } from "./ui.js";

type Decision = "approve" | "approve_ongoing" | "cancel";
type Busy = "" | Decision | "revoke";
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

type ConsentProps = {
  pending: Pending;
  zone: string;
  now: number;
  online: boolean;
  busy: Busy;
  close: () => void;
  decide: (action: Decision) => void;
};

export function ConsentDetails({ pending, zone, now, online }: Omit<ConsentProps, "busy" | "close" | "decide">) {
  return (
    <>
      <div className="consent-agent">
        <strong>{pending.client_name}</strong> <Badge variant="outline">Unverified name</Badge>
        <Code dir="ltr">{pending.redirect_uri}</Code>
        <p className="quiet small">Only allow access if you started this connection and recognize this address.</p>
      </div>
      {Date.parse(pending.expires_at) <= now && (
        <Notice kind="destructive">Request expired. Start again from your agent.</Notice>
      )}
      {!online && <Notice kind="warning">Reconnect to respond to this request.</Notice>}
      <div>
        <strong>This agent can</strong>
        <ul className="bullets">
          <li>Read your meal history and daily goal, if set</li>
          <li>Create meals you confirm in the agent</li>
          <li>Check whether a meal was saved</li>
        </ul>
        <p className="quiet small">It can’t change your profile, or edit or delete entries.</p>
      </div>
      <dl className="terms">
        <div>
          <dt>Request expires</dt>
          <dd>{stamp(pending.expires_at, zone, true)}</dd>
        </div>
        <div>
          <dt>Access lasts</dt>
          <dd>
            {pending.ongoing
              ? "Until you revoke it. Access renews automatically."
              : "24 hours after you approve."}
          </dd>
        </div>
      </dl>
    </>
  );
}

export function ConsentActions({ pending, now, online, busy, close, decide }: Omit<ConsentProps, "zone">) {
  const expired = Date.parse(pending.expires_at) <= now;
  const approve = pending.ongoing ? "approve_ongoing" : "approve";
  return (
    <DialogFooter>
      <ConfirmButton
        variant="outline"
        disabled={!!busy || (!online && !expired)}
        onClick={() => (expired ? close() : decide("cancel"))}
      >
        {expired ? "Close" : busy === "cancel" ? "Canceling…" : "Cancel request"}
      </ConfirmButton>
      <ConfirmButton disabled={!!busy || !online || expired} onClick={() => decide(approve)}>
        {busy === approve ? "Connecting…" : pending.ongoing ? "Allow until revoked" : "Allow for 24 hours"}
      </ConfirmButton>
    </DialogFooter>
  );
}

function Consent(props: ConsentProps) {
  const title = useRef<HTMLHeadingElement>(null);
  return (
    <Dialog
      open
      // A stray click outside must not answer a security question.
      disablePointerDismissal
      onOpenChange={(open) => {
        if (!open && !props.busy) props.close();
      }}
    >
      <DialogContent initialFocus={title}>
        <DialogHeader>
          <DialogTitle ref={title} tabIndex={-1}>
            Review agent access
          </DialogTitle>
        </DialogHeader>
        <ConsentDetails {...props} />
        <ConsentActions {...props} />
      </DialogContent>
    </Dialog>
  );
}

function External({ href, children }: { href: string; children: ReactNode }) {
  return (
    <Link href={href} target="_blank" rel="noopener noreferrer">
      {children}
      <span className="teddy-sr-only"> (opens in a new tab)</span>
    </Link>
  );
}

function Guide({ agent, children }: { agent: string; children: ReactNode }) {
  return (
    <Collapsible className="agent-guide">
      <CollapsibleTrigger render={<Button variant="ghost" />}>
        {agent}
        <Icon name="chevron-down" className="teddy-chevron" />
      </CollapsibleTrigger>
      <CollapsibleContent keepMounted>{children}</CollapsibleContent>
    </Collapsible>
  );
}

function ConnectionGuide() {
  const link = useRef<HTMLInputElement>(null);
  const [feedback, setFeedback] = useState("");
  const server = location.origin + "/mcp";
  const host = location.hostname.replace(/\.$/, "");
  // Hosted assistants can only reach a public HTTPS address.
  const hosted =
    location.protocol === "https:" &&
    host.includes(".") &&
    !/\.(localhost|local)$/.test(host) &&
    !/^(0|10|127|169\.254|172\.(1[6-9]|2\d|3[01])|192\.168)\.[\d.]+$/.test(host);
  const claude =
    "https://claude.ai/customize/connectors?modal=add-custom-connector" +
    "&connectorName=Calorie%20Tracker&connectorUrl=" +
    encodeURIComponent(server);

  async function copy() {
    const field = link.current;
    if (!field) return;
    try {
      await navigator.clipboard.writeText(server);
      setFeedback("Link copied.");
    } catch {
      field.focus();
      field.setSelectionRange(0, field.value.length);
      setFeedback("Copy the selected link.");
    }
  }

  return (
    <section className="guide" aria-labelledby="guide">
      <Heading level={2} size={4} id="guide">
        Connect an agent
      </Heading>
      {hosted ? (
        <>
          <ButtonLink className="claude-setup" href={claude} target="_blank" rel="noopener noreferrer">
            Set up in Claude
            <Icon name="external" />
            <span className="teddy-sr-only"> (opens in a new tab)</span>
          </ButtonLink>
          <p className="quiet small">
            Add the prefilled connector, then choose <strong>Connect</strong>. If asked, choose <strong>OAuth</strong>{" "}
            and <strong>Register automatically (DCR)</strong>. If sign-in clears the form, name it Calorie Tracker and
            use the URL below.
          </p>
        </>
      ) : (
        <Text className="quiet">
          This address is for local testing. Open your journal at its public HTTPS address to set up Claude, ChatGPT or
          Gemini.
        </Text>
      )}
      <Field>
        <FieldLabel>{hosted ? "MCP server URL" : "Local MCP server URL"}</FieldLabel>
        <div className="copy-row">
          <Input
            id="mcp-link"
            ref={link}
            readOnly
            className="mono"
            value={server}
            onFocus={(event) => event.currentTarget.select()}
          />
          <Button id="copy-link" variant="outline" onClick={() => void copy()}>
            <Icon name="copy" />
            Copy link
          </Button>
        </div>
      </Field>
      <p className="quiet small" role="status">
        {feedback}
      </p>
      <div>
        <Guide agent="ChatGPT">
          <p>
            On ChatGPT web, open <External href="https://chatgpt.com/plugins">Plugins</External>, select{" "}
            <strong>+</strong>, then <strong>Add custom MCP server</strong>. Name it Calorie Tracker, paste the URL
            under Connection and choose OAuth. Review the warning and select <strong>Create as a plugin</strong>.
          </p>
          <p className="quiet small">Access varies by plan and workspace permissions.</p>
        </Guide>
        <Guide agent="Gemini">
          <p>
            Open <External href="https://gemini.google.com/apps">Gemini Connected Apps</External> on the web. Under{" "}
            <strong>Custom apps</strong>, add a custom app, paste the URL and choose <strong>Next</strong>.
          </p>
          <p className="quiet small">
            For US users 18+ with a personal Google Account. Use Gemini in English with History on.
          </p>
        </Guide>
        <Guide agent="Other agents">
          <p>
            Use an agent that supports remote MCP with OAuth. In <strong>Tools</strong> or <strong>Connectors</strong>,
            add a custom remote MCP server and paste the URL.
          </p>
        </Guide>
      </div>
      <Text>
        Sign in with the same account you use for this journal. Check the return address before you approve access.
      </Text>
      <strong>Approved agents</strong>
      <ul className="bullets">
        <li>Read your food history and daily goal</li>
        <li>Add entries only after you confirm them</li>
        <li>Never edit or delete entries, or change settings</li>
      </ul>
    </section>
  );
}

type Props = { db: Client; zone: string; online: boolean; ticket: string };

export function Agents({ db, zone, online, ticket }: Props) {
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
  const [busy, setBusy] = useState<Busy>("");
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

  // Rerender when the next approval or request runs out.
  useEffect(() => {
    const expiries = grants.flatMap((g) => (g.expires_at ? [Date.parse(g.expires_at)] : []));
    if (pending) expiries.push(Date.parse(pending.expires_at));
    const next = Math.min(...expiries.filter((expiry) => expiry > now));
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(() => setNow(Date.now()), Math.min(2147483647, Math.max(0, next - Date.now())));
    return () => clearTimeout(timer);
  }, [grants, pending, now]);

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
  function uncertain(text: string) {
    sequence.current++;
    setListState("stale");
    setError(text);
  }

  async function decide(decision: Decision) {
    if (busy || !pending || !online) return;
    if (Date.parse(pending.expires_at) <= Date.now()) return closeRequest();
    setBusy(decision);
    setError("");
    const result = await db.rpc("consent_decide", { ticket, decision });
    setBusy("");
    closeRequest();
    if (result.status === 429)
      return setError(`Access wasn’t granted. ${limitAdvice} Start again from your agent.`);
    if (result.error) return uncertain("Couldn’t confirm the result. Check agent access before reconnecting.");
    location.assign(result.data.redirect_uri);
  }

  async function revoke() {
    if (!confirm || busy || !online) return;
    setBusy("revoke");
    setError("");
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
    toast({ title: "Access revoked.", description: "Saved entries stay in your journal.", variant: "success" });
    await list();
    focus("check-grants");
  }

  const locked = !!busy || !online;
  const expired = (g: Grant) => g.expires_at !== null && Date.parse(g.expires_at) <= now;
  const sorted = [...grants].sort((a, b) => Number(expired(a)) - Number(expired(b)));
  const check = () => {
    setError("");
    void list().then(() => focus("check-grants"));
  };

  return (
    <>
      <PageHead
        title={<PageTitle>Agents</PageTitle>}
        sub="Chat assistants that can use your journal"
        nav={null}
        actions={
          <IconButton
            id="check-grants"
            icon="refresh"
            label="Check agent access"
            disabled={locked || listing}
            onClick={check}
          />
        }
      />
      {error && (
        <Notice
          kind="destructive"
          action={
            stale && online ? (
              <Button size="sm" variant="outline" onClick={check}>
                Check agent access
              </Button>
            ) : (
              <Button size="sm" variant="outline" onClick={() => setError("")}>
                Dismiss
              </Button>
            )
          }
        >
          {error}
        </Notice>
      )}
      <div className="split split-agents">
        <section className="grants" aria-busy={listing} aria-labelledby="connected">
          <Heading level={2} size={4} id="connected">
            Connected agents
          </Heading>
          {stale && !error && <Notice kind="warning">Couldn’t refresh agent access.</Notice>}
          {listing && !sorted.length && <Skeleton style={{ height: 64 }} />}
          {listState === "ready" && !sorted.length && (
            <Empty>
              <EmptyMedia>
                <Icon name="link" />
              </EmptyMedia>
              <EmptyTitle>No agents connected</EmptyTitle>
            </Empty>
          )}
          <ItemGroup>
            {sorted.map((g) => {
              const over = expired(g);
              return (
                <Item key={connectionKey(g)} className="grant" render={<article />}>
                  <ItemContent>
                    <ItemTitle>
                      {g.client_name}{" "}
                      <Badge variant={over ? "secondary" : "success"}>
                        {stale && "Last known: "}
                        {over ? "Expired" : "Connected"}
                      </Badge>
                    </ItemTitle>
                    <ItemDescription>Approved {stamp(g.approved_at, zone)}</ItemDescription>
                    <ItemDescription>
                      {g.expires_at === null
                        ? "Access lasts until you revoke it."
                        : `${over ? "Expired" : "Expires"} ${stamp(g.expires_at, zone)}`}
                    </ItemDescription>
                  </ItemContent>
                  {!over && (
                    <Button
                      variant="outline"
                      disabled={locked || stale || listing}
                      onClick={() => setConfirm(g)}
                      aria-label={`Revoke access for ${g.client_name}, approved ${stamp(g.approved_at, zone)}`}
                    >
                      Revoke
                    </Button>
                  )}
                </Item>
              );
            })}
          </ItemGroup>
          {sorted.length > 0 && (
            <p className="quiet small">Agents choose their own names. Check the approval time before revoking.</p>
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
          decide={(decision) => void decide(decision)}
        />
      )}
      {confirm && (
        <Confirm
          title={`Revoke access for ${confirm.client_name}?`}
          description={`Approved ${stamp(confirm.approved_at, zone)}. An action already in progress may finish. Saved entries stay in your journal.`}
          keep="Keep connected"
          action={busy ? "Revoking…" : "Revoke access"}
          destructive
          busy={!!busy}
          disabled={!online}
          cancel={() => setConfirm(undefined)}
          confirm={() => void revoke()}
        />
      )}
    </>
  );
}
