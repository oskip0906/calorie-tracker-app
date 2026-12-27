import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  friendName,
  type Friend,
  type FriendList,
  type FriendPreview,
  type FriendReceipt,
} from "../shared/friends.js";
import { ConfirmButton, PageHead, PageTitle, IconButton, Notice, type Client } from "./ui.js";
import { pretty } from "./format.js";
import { Button } from "@/components/teddyui/button";
import { Heading } from "@/components/teddyui/text";
import { Input } from "@/components/teddyui/input";
import { Icon } from "@/components/teddyui/icon";
import {
  Dialog as TeddyDialog,
  DialogHeader,
  DialogContent,
  DialogTitle,
  DialogFooter,
} from "@/components/teddyui/dialog";

type Props = { db: Client; online: boolean; selected: string | undefined; select: (id: string) => void };
type Peer = FriendList["requests"][number];
type Invite = NonNullable<FriendList["invite"]> & { code: string };
type Dialog =
  | { kind: "invite" | "request" }
  | { kind: "review" | "unblock"; peer: Peer }
  | { kind: "remove" | "block"; peer: Friend }
  | { kind: "share"; peer: Friend; preview: FriendPreview };

const operation = () => ({ operation_id: crypto.randomUUID() });
const change = ({ id, version }: Friend) => ({ id, version, ...operation() });
const status = (f: Friend) =>
  f.outgoing ? (f.incoming ? "Both share" : "You share") : f.incoming ? "Shares with you" : "Neither shares";

function FriendDialog({
  title,
  preview,
  cancel,
  busy,
  actions,
  children,
}: {
  title: string;
  preview: boolean;
  cancel: () => void;
  busy: boolean;
  actions: ReactNode;
  children: ReactNode;
}) {
  const first = useRef<HTMLButtonElement>(null);
  return (
    <TeddyDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) cancel();
      }}
    >
      <DialogContent
        className="friend-dialog"
        showClose={!busy}
        finalFocus={preview ? () => document.getElementById("friend-share") : undefined}
        initialFocus={() => document.querySelector<HTMLInputElement>(".friend-dialog input") ?? first.current}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        {children}
        <DialogFooter>
          <Button variant="outline" ref={first} disabled={busy} onClick={cancel}>
            Cancel
          </Button>
          {actions}
        </DialogFooter>
      </DialogContent>
    </TeddyDialog>
  );
}

function Week({ days, title }: { days: FriendPreview["days"]; title: string }) {
  const max = Math.max(1, ...days.map((d) => d.kcal ?? 0));
  return (
    <div className="stack tight">
      <table className="shared-week">
        <caption>{title}</caption>
        <thead>
          <tr>
            <th>Date</th>
            <th aria-label="Relative estimate" />
            <th>Estimate</th>
          </tr>
        </thead>
        <tbody>
          {days.map(({ date, kcal }, i) => (
            <tr key={date}>
              <th scope="row">
                <time dateTime={date}>{pretty(date, { month: "short", day: "numeric" })}</time>
                {i === 6 && <small>Today so far</small>}
              </th>
              <td>
                <svg viewBox="0 0 100 6" preserveAspectRatio="none" aria-hidden="true">
                  <rect width="100" height="6" rx="3" className="shared-track" />
                  {kcal !== null && <rect width={(100 * kcal) / max} height="6" rx="3" />}
                </svg>
              </td>
              <td>{kcal === null ? "No entries" : "~" + kcal.toLocaleString() + " kcal"}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {days.every((d) => d.kcal === null) && <p>No entries this week.</p>}
    </div>
  );
}

function History({ db, peer, lost }: { db: Client; peer: Friend; lost: () => void }) {
  const [days, setDays] = useState<FriendPreview["days"]>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const region = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // Keep focus on the same region across loading, retries and timed refreshes.
    region.current?.focus();
    const controller = new AbortController();
    let timer: number;
    async function refresh() {
      setDays(undefined);
      setFailed(false);
      if (document.hidden || !navigator.onLine) return;
      const start = Date.now();
      const result = await db.rpc("friend_history", { id: peer.id }, controller.signal);
      if (controller.signal.aborted || document.hidden || !navigator.onLine) return;
      if (result.status === 404) return lost();
      const ttl = Math.min(start + 15000, db.expiresAt()) - Date.now();
      if (result.error || ttl <= 0) {
        setFailed(true);
        return;
      }
      setDays(result.data.days);
      timer = window.setTimeout(refresh, ttl);
    }
    void refresh();
    return () => {
      controller.abort();
      clearTimeout(timer);
    };
  }, [db, peer.id, retry, lost]);
  return (
    <div role="region" aria-label={peer.name + "’s shared week"} tabIndex={-1} ref={region}>
      {failed ? (
        <Notice kind="warning">
          Couldn’t verify access.{" "}
          <Button variant="link" onClick={() => setRetry((n) => n + 1)}>
            Retry
          </Button>
        </Notice>
      ) : days ? (
        <Week days={days} title={peer.name + "’s last 7 days · Their local dates"} />
      ) : (
        <p role="status" aria-busy="true">
          Checking access…
        </p>
      )}
    </div>
  );
}

function Code({ invite }: { invite: Invite }) {
  const [message, setMessage] = useState("");
  const text = `Sign in with Google at ${location.origin}, set your time zone, then open Friends → Enter code. Use this code once within 24 hours: ${invite.code}`;
  return (
    <div className="stack tight">
      <label>
        Your one-use code
        <Input readOnly value={invite.code} onFocus={(e) => e.target.select()} />
      </label>
      <p>Send privately to someone you know. This code won’t appear again after you leave.</p>
      <Button
        variant="outline"
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(text);
            setMessage("Copied with sign-in instructions.");
          } catch {
            setMessage("Select the code above and copy it manually.");
          }
        }}
      >
        Copy code and instructions
      </Button>
      <span role="status">{message}</span>
    </div>
  );
}

export default function Friends({ db, online, selected, select }: Props) {
  const [data, setData] = useState<FriendList>();
  const [dialog, setDialog] = useState<Dialog>();
  const [name, setName] = useState("");
  const [code, setCode] = useState("");
  const [invite, setInvite] = useState<Invite>();
  const [receipt, setReceipt] = useState<FriendReceipt>();
  const [reading, setReading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const [message, setMessage] = useState("");
  const [visible, setVisible] = useState(!document.hidden);
  const controller = useRef<AbortController | null>(null);
  const generation = useRef(0);
  const sending = useRef(false);
  const feedback = useRef<HTMLDivElement>(null);
  const position = useRef<{ id: string; scroll: number } | null>(null);
  const peer = data?.friends.find((f) => f.id === selected);
  const enabled = db.friendsMode === "on";
  const available = online && visible;
  // The list unmounts while a write is reconciled. Give the result a stable
  // target instead of focusing a disappearing or newly destructive button.
  useLayoutEffect(() => {
    if (!message || busy || dialog) return;
    const frame = requestAnimationFrame(() => {
      if (document.activeElement === document.body) feedback.current?.focus();
    });
    return () => cancelAnimationFrame(frame);
  }, [message, busy, dialog]);
  const cancel = () => {
    setDialog(undefined);
    setName("");
    setCode("");
  };
  const clear = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    setData(undefined);
    setReading(false);
    setDialog(undefined);
    setCode("");
    setName("");
    setMessage("");
  }, []);
  const refresh = useCallback(async () => {
    controller.current?.abort();
    const request = new AbortController();
    controller.current = request;
    const seq = ++generation.current;
    setFailed(false);
    setData(undefined);
    if (!navigator.onLine || document.hidden) return;
    const result = await db.rpc("friends_list", {}, request.signal);
    if (seq !== generation.current || request.signal.aborted) return;
    if (result.error) {
      setFailed(true);
      return;
    }
    setData(result.data);
    setReceipt((old) => (old && result.data.friends.some((f) => f.phrase === old.phrase) ? undefined : old));
    setInvite((old) => (old?.id === result.data.invite?.id ? old : undefined));
  }, [db]);
  const lost = useCallback(() => {
    setReading(false);
    setMessage("This history is no longer available.");
    void refresh();
  }, [refresh]);
  useLayoutEffect(() => {
    function hide() {
      clear();
      setVisible(false);
    }
    function show() {
      if (!document.hidden) {
        setVisible(true);
        void refresh();
      } else hide();
    }
    function changed(e: StorageEvent) {
      if (e.key === "tracker-friends") {
        clear();
        void refresh();
      }
    }
    window.addEventListener("storage", changed);
    window.addEventListener("pagehide", hide);
    window.addEventListener("pageshow", show);
    window.addEventListener("offline", hide);
    window.addEventListener("online", show);
    document.addEventListener("visibilitychange", show);
    if (online) void refresh();
    return () => {
      controller.current?.abort();
      generation.current++;
      window.removeEventListener("storage", changed);
      window.removeEventListener("pagehide", hide);
      window.removeEventListener("pageshow", show);
      window.removeEventListener("offline", hide);
      window.removeEventListener("online", show);
      document.removeEventListener("visibilitychange", show);
    };
  }, [clear, refresh, online]);
  useLayoutEffect(() => {
    setReading(false);
    cancel();
    if (selected) setInvite(undefined);
  }, [selected]);
  useEffect(() => {
    const back = position.current;
    if (!selected && data && back) {
      position.current = null;
      const frame = requestAnimationFrame(() => {
        window.scrollTo(0, back.scroll);
        document.getElementById("friend-" + back.id)?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [selected, data]);
  useEffect(() => {
    if (!data?.invite) return;
    const timer = window.setTimeout(
      () => void refresh(),
      Math.max(30000, Date.parse(data.invite.expires_at) - Date.now() + 250),
    );
    return () => clearTimeout(timer);
  }, [data, refresh]);
  useEffect(() => {
    if (!receipt) return;
    const timer = window.setTimeout(() => setReceipt(undefined), 86400000);
    return () => clearTimeout(timer);
  }, [receipt]);
  function open(f: Friend) {
    setMessage("");
    if (!selected) position.current = { id: f.id, scroll: window.scrollY };
    select(f.id);
  }
  async function apply<T>(
    send: () => Promise<{ status: number; data: T | null; code?: string }>,
    success: (value: T) => string,
  ) {
    if (sending.current || !available || !navigator.onLine) return;
    sending.current = true;
    const seq = generation.current;
    setBusy(true);
    setReading(false);
    setMessage("");
    const result = await send();
    sending.current = false;
    setBusy(false);
    try {
      localStorage.setItem("tracker-friends", crypto.randomUUID());
    } catch {
      /* no cross-tab storage */
    }
    if (seq !== generation.current) {
      if (!document.hidden) void refresh();
      return;
    }
    cancel();
    if (result.data) setMessage(success(result.data));
    else if (result.code === "removed")
      setMessage("Both shares ended and the friend was removed. The block couldn’t be saved.");
    else if (result.status === 409) setMessage("This changed. Review the latest details and try again.");
    else if (result.status === 429)
      setMessage("Limit reached. Try again later. If blocking fails, remove the friend to end both shares.");
    else if (result.status === 404) setMessage("This is no longer available.");
    else setMessage("Couldn’t confirm this change. Check the refreshed list before trying again.");
    await refresh();
  }
  async function preview(f: Friend) {
    const seq = generation.current;
    setBusy(true);
    setMessage("Preparing your preview…");
    setReading(false);
    const result = await db.rpc("friend_preview", { id: f.id }, controller.current?.signal);
    setBusy(false);
    if (seq !== generation.current || history.state?.friend !== f.id) return;
    if (result.error) {
      setMessage("Couldn’t load your preview. Refresh and try again.");
      return;
    }
    setMessage("");
    setDialog({ kind: "share", peer: f, preview: result.data });
  }
  function submit() {
    if (dialog?.kind === "invite")
      return apply(
        () => db.rpc("friend_invite_create", { name, replace: data?.invite?.id ?? null, ...operation() }),
        (v) => {
          setInvite(v);
          return "Code created.";
        },
      );
    if (dialog?.kind === "request")
      return apply(
        () => db.rpc("friend_request", { name, code: code.trim(), ...operation() }),
        (v) => {
          setReceipt(v);
          return "Request submitted.";
        },
      );
    if (dialog?.kind === "share")
      return apply(
        () => db.rpc("friend_share", { ...change(dialog.peer), on: true, proof: dialog.preview.proof }),
        () => "Your week is shared.",
      );
    if (dialog?.kind === "remove" || dialog?.kind === "block") {
      const block = dialog.kind === "block";
      return apply(
        () => db.rpc(block ? "friend_block" : "friend_remove", change(dialog.peer)),
        () => {
          if (history.state?.friend === dialog.peer.id) history.back();
          return block ? "Blocked. Both shares ended." : "Removed. Both shares ended.";
        },
      );
    }
    if (dialog?.kind === "unblock")
      return apply(
        () => db.rpc("friend_unblock", { id: dialog.peer.id, ...operation() }),
        () => "Unblocked. You’ll need a new code to reconnect.",
      );
  }
  const decide = (id: string, decision: "accept" | "decline" | "block") =>
    apply(
      () => db.rpc("friend_decide", { id, decision, ...operation() }),
      () => (decision === "accept" ? "Connected. Neither of you shares yet." : "Request closed."),
    );
  const titles = {
    invite: "Create code",
    request: "Enter code",
    review: "Review request",
    share: "Share my week",
    remove: "Remove friend",
    block: "Block person",
    unblock: "Unblock person",
  };
  const validName = friendName.safeParse(name).success;
  const invalid =
    dialog?.kind === "invite"
      ? !validName
      : dialog?.kind === "request"
        ? !validName || !/^[\w-]{32}$/.test(code.trim())
        : false;
  return (
    <section className="friends">
      <PageHead
        title={<PageTitle>Friends</PageTitle>}
        sub="Choose who can see your daily calorie estimates."
        nav={null}
        actions={
          <IconButton
            icon="refresh"
            label="Refresh friends"
            disabled={busy || !available}
            onClick={() => {
              setMessage("");
              void refresh();
            }}
          />
        }
      />
      {!enabled && (
        <Notice kind="warning">Sharing is paused. You can still stop sharing, remove or block.</Notice>
      )}
      <div role="status" ref={feedback} tabIndex={-1}>
        {message && <Notice>{message}</Notice>}
      </div>
      {available && failed && (
        <Notice kind="warning">
          Couldn’t load friends.{" "}
          <Button variant="link" onClick={() => void refresh()}>
            Retry
          </Button>
        </Notice>
      )}
      {available && !failed && !data && (
        <p role="status" aria-busy="true">
          Loading friends…
        </p>
      )}
      {available && data && (
        <div className={"friends-grid" + (selected ? " chosen" : "")} aria-busy={busy}>
          <aside className="stack">
            {enabled && (
              <div className="row">
                <Button variant="default" disabled={busy} onClick={() => setDialog({ kind: "invite" })}>
                  <Icon name="plus" />
                  Create code
                </Button>
                <Button variant="outline" disabled={busy} onClick={() => setDialog({ kind: "request" })}>
                  Enter code
                </Button>
              </div>
            )}
            {data.invite && (
              <div className="stack tight">
                {invite && invite.id === data.invite.id && <Code invite={invite} />}
                <p>Code expires {new Date(data.invite.expires_at).toLocaleString()}</p>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    apply(
                      () => db.rpc("friend_invite_cancel", { id: data.invite!.id, ...operation() }),
                      () => "Code canceled.",
                    )
                  }
                >
                  Cancel code
                </Button>
              </div>
            )}
            {receipt && (
              <Notice>
                <p>
                  Compare <strong>{receipt.phrase}</strong> privately with the person who sent the code. Only
                  an accepted request appears in your friends list.
                </p>
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() =>
                    apply(
                      () => db.rpc("friend_withdraw", { id: receipt.id, ...operation() }),
                      () => {
                        setReceipt(undefined);
                        return "Withdrawal submitted.";
                      },
                    )
                  }
                >
                  Withdraw request
                </Button>
              </Notice>
            )}
            {enabled && data.requests.length > 0 && (
              <section>
                <Heading level={2} size={4}>
                  Requests
                </Heading>
                {data.requests.map((r) => (
                  <div className="between friend-row" key={r.id}>
                    <span>
                      {r.name} · {r.phrase}
                    </span>
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setDialog({ kind: "review", peer: r })}
                    >
                      Review
                    </Button>
                  </div>
                ))}
              </section>
            )}
            <section className="stack tight">
              <Heading level={2} size={4}>
                Your friends
              </Heading>
              {data.friends.length === 0 && (
                <p className="quiet">Add someone with a private code. Your journal stays private.</p>
              )}
              {data.friends.map((f) => (
                <Button
                  key={f.id}
                  id={"friend-" + f.id}
                  variant="ghost"
                  className="friend-row"
                  aria-current={selected === f.id ? "true" : undefined}
                  disabled={busy}
                  onClick={() => open(f)}
                >
                  <span>
                    <strong>{f.name}</strong>
                    <small>{f.phrase}</small>
                  </span>
                  <span>{status(f)}</span>
                  <Icon name="chevron-right" />
                </Button>
              ))}
            </section>
            <details>
              <summary>Blocked people ({data.blocks.length})</summary>
              {data.blocks.length === 0 && <p>No blocked people.</p>}
              {data.blocks.map((p) => (
                <div className="between friend-row" key={p.id}>
                  <span>
                    {p.name} · {p.phrase}
                  </span>
                  {enabled && (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() => setDialog({ kind: "unblock", peer: p })}
                    >
                      Unblock
                    </Button>
                  )}
                </div>
              ))}
            </details>
          </aside>
          <div className="stack friend-detail" id="friend-detail" tabIndex={-1}>
            {selected && (
              <div>
                <Button variant="outline" disabled={busy} onClick={() => history.back()}>
                  <Icon name="arrow-left" />
                  Back to friends
                </Button>
              </div>
            )}
            {!selected ? (
              <p className="quiet">Choose a friend to see sharing options.</p>
            ) : !peer ? (
              <p role="status">This friendship is no longer available.</p>
            ) : (
              <>
                <div>
                  <Heading level={2} size={4}>
                    {peer.name}
                  </Heading>
                  <p className="quiet">Unverified name · {peer.phrase}</p>
                </div>
                <div className="between friend-row">
                  <strong>{peer.outgoing ? "You share your week" : "Your week is private"}</strong>
                  {peer.outgoing ? (
                    <Button
                      variant="outline"
                      disabled={busy}
                      onClick={() =>
                        apply(
                          () => db.rpc("friend_share", { ...change(peer), on: false }),
                          () => "Sharing stopped.",
                        )
                      }
                    >
                      Stop sharing
                    </Button>
                  ) : (
                    enabled && (
                      <Button
                        id="friend-share"
                        variant="default"
                        disabled={busy}
                        onClick={() => preview(peer)}
                      >
                        Share my week
                      </Button>
                    )
                  )}
                </div>
                {enabled &&
                  (peer.incoming ? (
                    reading ? (
                      <History key={peer.id} db={db} peer={peer} lost={lost} />
                    ) : (
                      <div>
                        <Button variant="outline" disabled={busy} onClick={() => setReading(true)}>
                          View history
                        </Button>
                      </div>
                    )
                  ) : (
                    <p>{peer.name} hasn’t shared a week.</p>
                  ))}
                <div className="row friend-row">
                  <Button
                    variant="outline"
                    disabled={busy}
                    onClick={() => setDialog({ kind: "remove", peer })}
                  >
                    Remove
                  </Button>
                  <Button
                    variant="destructive"
                    disabled={busy}
                    onClick={() => setDialog({ kind: "block", peer })}
                  >
                    Block
                  </Button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
      {dialog && available && (
        <FriendDialog
          title={titles[dialog.kind]}
          preview={dialog.kind === "share"}
          cancel={cancel}
          busy={busy}
          actions={
            <>
              {dialog.kind === "review" ? (
                <>
                  <Button variant="outline" disabled={busy} onClick={() => decide(dialog.peer.id, "decline")}>
                    Decline
                  </Button>
                  <ConfirmButton
                    variant="destructive"
                    disabled={busy}
                    onClick={() => decide(dialog.peer.id, "block")}
                  >
                    Block
                  </ConfirmButton>
                  <ConfirmButton
                    variant="default"
                    disabled={busy}
                    onClick={() => decide(dialog.peer.id, "accept")}
                  >
                    Accept
                  </ConfirmButton>
                </>
              ) : (
                <ConfirmButton
                  variant={dialog.kind === "block" || dialog.kind === "remove" ? "destructive" : "default"}
                  disabled={busy || invalid}
                  onClick={submit}
                >
                  {dialog.kind === "request"
                    ? "Send request"
                    : dialog.kind === "share"
                      ? "Share with " + dialog.peer.name
                      : titles[dialog.kind]}
                </ConfirmButton>
              )}
            </>
          }
        >
          {(dialog.kind === "invite" || dialog.kind === "request") && (
            <div className="stack">
              {dialog.kind === "request" && (
                <label>
                  One-use code
                  <Input
                    autoComplete="off"
                    spellCheck={false}
                    value={code}
                    onChange={(e) => setCode(e.target.value)}
                  />
                </label>
              )}
              <label>
                Name for this friendship
                <Input autoComplete="off" value={name} onChange={(e) => setName(e.target.value)} />
              </label>
              <p className="small">Use 1–32 characters without links. Names are unverified.</p>
              {dialog.kind === "request" && code.trim() && !/^[\w-]{32}$/.test(code.trim()) && (
                <p role="status">Enter all 32 characters of the code.</p>
              )}
              {dialog.kind === "invite" ? (
                <p>
                  Send this code privately. It expires in 24 hours.{" "}
                  {data?.invite && "Creating a new code closes your earlier invitation."}
                </p>
              ) : (
                <p>Only your chosen name is sent. No journal information is shared.</p>
              )}
            </div>
          )}
          {"peer" in dialog && (
            <p>
              <strong>{dialog.peer.name}</strong> · {dialog.peer.phrase}
            </p>
          )}
          {dialog.kind === "review" && (
            <p>
              This name is unverified. Compare the phrase in your existing conversation before accepting.
              Accepting shares no journal information.
            </p>
          )}
          {dialog.kind === "share" && (
            <>
              <p>
                Includes earlier entries this week and updates every day until you stop. Your friend can save
                what they see.
              </p>
              <p>
                Changing your time zone can regroup totals. Changes today can suggest meal times. They won’t
                see meals, notes, goals or agents.
              </p>
              <Week days={dialog.preview.days} title="Your last 7 days" />
            </>
          )}
          {(dialog.kind === "remove" || dialog.kind === "block") && (
            <p>
              Both shares end.{" "}
              {dialog.kind === "block"
                ? "You can’t reconnect while blocked. They won’t be notified."
                : "You’ll need a fresh code and new permission to share again."}
            </p>
          )}
          {dialog.kind === "unblock" && (
            <p>This clears your block only. It won’t restore a friendship or sharing.</p>
          )}
        </FriendDialog>
      )}
    </section>
  );
}
