import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { friendName, type Friend, type FriendList } from "../shared/friends.js";
import { ConfirmButton, PageHead, PageTitle, IconButton, Notice, type Client } from "./ui.js";
import History from "./FriendHistory.js";
import { Button } from "@/components/teddyui/button";
import { Heading } from "@/components/teddyui/text";
import { Input } from "@/components/teddyui/input";
import { Icon } from "@/components/teddyui/icon";
import { Dialog, DialogHeader, DialogContent, DialogTitle, DialogFooter } from "@/components/teddyui/dialog";

type Props = { db: Client; online: boolean; selected: string | undefined; select: (id: string) => void };
const labels = {
  username: "Save username",
  leave: "Remove username",
  request: "Send request",
  accept: "Accept request",
  decline: "Decline",
  withdraw: "Withdraw",
  remove: "Unfriend",
  block: "Block",
  unblock: "Unblock",
};
type Action =
  | { kind: "username" | "request" }
  | { kind: "leave"; membership: string }
  | { kind: Exclude<keyof typeof labels, "username" | "request" | "leave">; peer: Friend };

function Consent() {
  return (
    <div className="stack tight">
      <strong>Acceptance shares both journals immediately.</strong>
      <p>
        You’ll both have read-only access to every week, including before you became friends. You’ll see daily
        totals, meals with food names, amounts and calories, and today’s progress toward the current goal.
      </p>
      <p>
        Notes stay private. Either of you can unfriend or block to end access for both. Only connect with
        someone whose username you’ve confirmed.
      </p>
    </div>
  );
}

export default function Friends({ db, online, selected, select }: Props) {
  const [data, setData] = useState<FriendList>();
  const [dialog, setDialog] = useState<Action>();
  const [dismissed, setDismissed] = useState<"remove" | "block">();
  const [name, setName] = useState("");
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
  };
  const clear = useCallback(() => {
    generation.current++;
    controller.current?.abort();
    setData(undefined);
    setDialog(undefined);
    setName("");
    setMessage("");
  }, []);
  const refresh = useCallback(async () => {
    setDismissed(undefined);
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
  }, [db]);
  function onUnavailable() {
    setDialog(undefined);
    setMessage("This history is no longer available.");
    void refresh();
  }
  function onRename(name: string) {
    setData(
      (current) =>
        current && {
          ...current,
          friends: current.friends.map((f) => (f.id === selected ? { ...f, name } : f)),
        },
    );
    setDismissed(dialog?.kind === "remove" || dialog?.kind === "block" ? dialog.kind : undefined);
    setDialog(undefined);
  }
  function confirmFriend(kind: "remove" | "block", peer: Friend) {
    setDismissed(undefined);
    setDialog({ kind, peer });
  }
  useLayoutEffect(() => {
    if (!dismissed) return;
    const frame = requestAnimationFrame(() => {
      document.getElementById("friend-" + dismissed)?.focus({ preventScroll: true });
    });
    return () => cancelAnimationFrame(frame);
  }, [dismissed]);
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
    setDismissed(undefined);
    cancel();
  }, [selected]);
  useEffect(() => {
    const back = position.current;
    if (!selected && data && back) {
      const frame = requestAnimationFrame(() => {
        position.current = null;
        window.scrollTo(0, back.scroll);
        (document.getElementById("friend-" + back.id) ?? feedback.current)?.focus({ preventScroll: true });
      });
      return () => cancelAnimationFrame(frame);
    }
  }, [selected, data]);
  function open(f: Friend) {
    setMessage("");
    position.current = { id: f.id, scroll: window.scrollY };
    select(f.id);
  }
  async function apply(action: Action) {
    if (sending.current || !available || !navigator.onLine || !data) return;
    sending.current = true;
    const seq = generation.current;
    setBusy(true);
    setMessage("");
    const operation_id = crypto.randomUUID();
    const submit = () => {
      if ("peer" in action) return db.rpc(`friend_${action.kind}`, { id: action.peer.id, operation_id });
      if (action.kind === "leave")
        return db.rpc("friend_leave", { membership: action.membership, operation_id });
      if (action.kind === "username")
        return db.rpc("friend_username", { name, previous: data.username, operation_id });
      return db.rpc("friend_request", { name, from: data.username!, operation_id });
    };
    const result = await submit();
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
    if (result.data) {
      setMessage(
        {
          username: "Username saved.",
          leave:
            "Username removed. Sharing ended and your Friends copy was deleted. Your journal is unchanged.",
          request: "Request sent.",
          accept: "You’re friends. You can now view each other’s history.",
          decline: "Request declined.",
          withdraw: "Request withdrawn.",
          remove: "Unfriended. Access ended for both of you.",
          block: "Blocked. Neither of you can view the other’s history.",
          unblock: "Unblocked. Reconnecting requires a new request.",
        }[action.kind],
      );
    } else if (result.code === "removed") setMessage("Connection removed. The block couldn’t be saved.");
    else if (result.status === 409 && action.kind === "username")
      setMessage("Username unavailable or changed. Check your username and try again.");
    else if (result.status === 409 && action.kind === "leave")
      setMessage("Your username changed. Nothing was removed. Check the refreshed list.");
    else if (result.status === 409 && action.kind === "request")
      setMessage("Couldn’t send a request. Check the exact username and your requests.");
    else if (result.status === 429) setMessage("Limit reached. Try again later.");
    else if ([404, 409].includes(result.status))
      setMessage("This is no longer available. Check the refreshed list.");
    else setMessage("Couldn’t confirm this change. Check the refreshed list before trying again.");
    if ((result.data || result.code === "removed") && selected && history.state?.friend === selected)
      history.back();
    await refresh();
  }
  const username = data?.username;
  const membership = data?.membership;
  const kind = dialog?.kind;
  const editing = kind === "username" || kind === "request";
  const invalid = editing && !friendName.safeParse(name).success;
  function requests(title: string, rows: Friend[], incoming: boolean) {
    return (
      rows.length > 0 && (
        <section className="stack tight">
          <Heading size={4}>
            {title} ({rows.length})
          </Heading>
          {rows.map((person) => (
            <div key={person.id} role="group" aria-label={"@" + person.name} className="friend-row between">
              <strong>@{person.name}</strong>
              <div className="row">
                {incoming && enabled && (
                  <Button disabled={busy} onClick={() => setDialog({ kind: "accept", peer: person })}>
                    Review
                  </Button>
                )}
                <Button
                  variant="outline"
                  disabled={busy}
                  onClick={() => apply({ kind: incoming ? "decline" : "withdraw", peer: person })}
                >
                  {incoming ? "Decline" : "Withdraw"}
                </Button>
                <Button
                  variant="ghost"
                  disabled={busy}
                  onClick={() => setDialog({ kind: "block", peer: person })}
                >
                  Block
                </Button>
              </div>
            </div>
          ))}
        </section>
      )
    );
  }
  return (
    <section className="friends">
      <PageHead
        title={<PageTitle>Friends</PageTitle>}
        sub="Friends can read each other’s full history."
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
        <Notice kind="warning">
          History is paused.
          {username && " You can still close requests, unfriend, block or remove your username."}
        </Notice>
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
      {available && !failed && !data && <p role="status">Loading friends…</p>}
      {available &&
        data &&
        (selected ? (
          <section className="stack friend-detail" id="friend-detail" tabIndex={-1}>
            <div className="between">
              <Button variant="ghost" onClick={() => history.back()}>
                <Icon name="chevron-left" />
                Back to friends
              </Button>
              {peer && (
                <div className="row">
                  <Button
                    id="friend-remove"
                    variant="outline"
                    disabled={busy}
                    onClick={() => confirmFriend("remove", peer)}
                  >
                    Unfriend
                  </Button>
                  <Button
                    id="friend-block"
                    variant="ghost"
                    disabled={busy}
                    onClick={() => confirmFriend("block", peer)}
                  >
                    Block
                  </Button>
                </div>
              )}
            </div>
            {peer ? (
              <>
                <div aria-live="polite" aria-atomic="true">
                  <Heading size={3}>@{peer.name}</Heading>
                  <p className="page-sub">
                    {dismissed
                      ? `Username changed. ${labels[dismissed]} canceled.`
                      : "Read-only · Dates follow your friend’s time zone"}
                  </p>
                </div>
                {enabled && !busy && (
                  <History
                    key={peer.id}
                    db={db}
                    peer={peer}
                    onRename={onRename}
                    onUnavailable={onUnavailable}
                  />
                )}
              </>
            ) : (
              !message && <p>This friendship is no longer available.</p>
            )}
          </section>
        ) : (
          <div className="friends-grid">
            <aside className="stack">
              <div className="friend-progress stack tight">
                <Heading size={4}>{!username && enabled ? "Choose your username" : "Your username"}</Heading>
                {username && membership ? (
                  <>
                    <strong>@{username}</strong>
                    <div className="row">
                      {enabled && (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => {
                            setName(username);
                            setDialog({ kind: "username" });
                          }}
                        >
                          Edit username
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        className="friend-leave"
                        disabled={busy}
                        onClick={() => setDialog({ kind: "leave", membership })}
                      >
                        Remove username
                      </Button>
                    </div>
                  </>
                ) : enabled ? (
                  <>
                    <p>People who know your exact username can send you a request.</p>
                    <Button disabled={busy} onClick={() => setDialog({ kind: "username" })}>
                      Set username
                    </Button>
                  </>
                ) : (
                  <p>No active username. Your journal is private.</p>
                )}
              </div>
              {username && enabled && (
                <Button disabled={busy} onClick={() => setDialog({ kind: "request" })}>
                  <Icon name="plus" />
                  Add friend
                </Button>
              )}
              {requests("Incoming requests", data.incoming, true)}
              {requests("Outgoing requests", data.outgoing, false)}
              {data.blocks.length > 0 && (
                <details>
                  <summary>Blocked ({data.blocks.length})</summary>
                  {data.blocks.map((person) => (
                    <div className="friend-row between" key={person.id}>
                      <strong>@{person.name}</strong>
                      {enabled && (
                        <Button
                          variant="outline"
                          disabled={busy}
                          onClick={() => setDialog({ kind: "unblock", peer: person })}
                        >
                          Unblock
                        </Button>
                      )}
                    </div>
                  ))}
                </details>
              )}
            </aside>
            <section className="stack tight">
              <Heading size={3}>Your friends ({data.friends.length})</Heading>
              {!data.friends.length && (
                <>
                  <p>No friends yet.</p>
                  {enabled && (
                    <p className="page-sub">
                      When someone accepts, you’ll both see past and new meals, daily totals and today’s goal
                      progress. Notes stay private.
                    </p>
                  )}
                </>
              )}
              {data.friends.map((person) => (
                <Button
                  variant="ghost"
                  className="friend-row"
                  disabled={busy}
                  key={person.id}
                  id={"friend-" + person.id}
                  onClick={() => open(person)}
                >
                  <Icon name="user" />
                  <strong>@{person.name}</strong>
                  <span>{enabled ? "View history" : "Manage"}</span>
                  <Icon name="chevron-right" />
                </Button>
              ))}
            </section>
          </div>
        ))}
      {dialog && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !busy) cancel();
          }}
        >
          <DialogContent
            className="friend-dialog"
            aria-describedby={kind === "leave" || kind === "username" ? "friend-disclosure" : undefined}
            showClose={!busy}
            initialFocus={() => document.querySelector<HTMLElement>(".friend-dialog input, .friend-cancel")}
          >
            <DialogHeader>
              <DialogTitle>
                {"peer" in dialog
                  ? (kind === "accept" ? "Accept request from" : labels[dialog.kind]) +
                    " @" +
                    dialog.peer.name +
                    "?"
                  : kind === "leave"
                    ? `Remove username @${username}?`
                    : kind === "request"
                      ? "Add friend"
                      : username
                        ? "Edit username"
                        : "Set username"}
              </DialogTitle>
            </DialogHeader>
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                if (editing && !invalid) void apply(dialog);
              }}
            >
              {editing && (
                <label>
                  {kind === "request" ? "Friend’s exact username" : "Your username"}
                  <Input
                    autoComplete="off"
                    autoCapitalize="none"
                    spellCheck={false}
                    value={name}
                    aria-invalid={name.length > 0 && invalid}
                    disabled={busy}
                    onChange={(e) =>
                      setName(kind === "request" ? e.target.value.replace(/^@/, "") : e.target.value)
                    }
                    aria-describedby="handle-format"
                  />
                  <span className="page-sub" id="handle-format">
                    3–24 letters (a–z), numbers or underscores. Start with a letter. Case doesn’t matter.
                  </span>
                </label>
              )}
              {kind === "username" && (
                <div id="friend-disclosure" className="stack tight">
                  <p>
                    <strong>Accepted friends see your full history</strong>, including past meals, daily
                    totals and today’s goal progress. Notes stay private.
                  </p>
                  <p>
                    Until you remove your username, Friends keeps a redacted copy of your meals and goal in
                    sync, even if you have no friends.
                  </p>
                  {username && (
                    <p>
                      Changing your username cancels pending requests. Friends stay connected and see your new
                      name. We reserve old names for you.
                    </p>
                  )}
                </div>
              )}
              {kind === "leave" && (
                <div id="friend-disclosure" className="stack tight">
                  <p>
                    <strong>This ends all friendships and cancels all incoming and outgoing requests.</strong>{" "}
                    You’ll lose access to each other’s history.
                  </p>
                  <p>
                    We’ll delete your Friends copy of meals and goals and stop syncing. Your journal and goal
                    stay unchanged.
                  </p>
                  <p>
                    Your usernames stay reserved for you and blocks remain in place. If you rejoin, you’ll
                    need new requests to reconnect.
                  </p>
                </div>
              )}
              {kind === "request" && (
                <p>
                  Sending as <strong>@{username}</strong>. Nothing is shared until they accept.
                </p>
              )}
              {(kind === "request" || kind === "accept") && <Consent />}
              {kind === "remove" && (
                <p>Access ends immediately for both of you. You’ll need a new request to reconnect.</p>
              )}
              {kind === "block" && (
                <p>
                  This closes any request or friendship, ends access for both of you and prevents new requests
                  until you unblock.
                </p>
              )}
              {kind === "unblock" && (
                <p>
                  Once you both have usernames, you can send new requests. Neither of you gets access until a
                  request is accepted.
                </p>
              )}
              <DialogFooter>
                <Button className="friend-cancel" variant="outline" disabled={busy} onClick={cancel}>
                  Cancel
                </Button>
                {editing ? (
                  <Button type="submit" disabled={invalid || busy}>
                    {labels[dialog.kind]}
                  </Button>
                ) : (
                  <ConfirmButton
                    variant={
                      kind === "leave" || kind === "remove" || kind === "block" ? "destructive" : "default"
                    }
                    disabled={busy}
                    onClick={() => void apply(dialog)}
                  >
                    {labels[dialog.kind]}
                  </ConfirmButton>
                )}
              </DialogFooter>
            </form>
          </DialogContent>
        </Dialog>
      )}
    </section>
  );
}
