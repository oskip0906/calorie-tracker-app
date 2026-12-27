import type { z } from "zod";
import { profileFull } from "../shared/http.js";
import type { browser } from "../shared/operations.js";
import { journalReads } from "./journalReads.js";

type Methods = typeof browser;
type Reply<T> =
  | { error: false; status: 200; data: T }
  | { error: true; status: number; data: null; code?: "full" | "removed" };

export type Session = { authenticated: true; friends?: "on" | "revoke"; csrf: string; expires_at: string };

// Coordinate cookie updates across tabs, even if requests hit different app
// instances. Ordinary operations can run together. Sign-out waits for any
// in-flight Set-Cookie, and a second tab checks the newly rotated cookie.
function sessionFetch(path: string, options: RequestInit, exclusive = true) {
  const timeout = AbortSignal.timeout(12000);
  const signal = options.signal ? AbortSignal.any([options.signal, timeout]) : timeout;
  const send = () => fetch(path, { ...options, signal });
  if (typeof window === "undefined" || !navigator.locks) return send();
  const mode = exclusive ? "exclusive" : "shared";
  return navigator.locks.request("tracker-session", { mode, signal }, send);
}

export async function getSession(): Promise<Session | null> {
  const response = await sessionFetch("/api/session", {
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
  });
  if (!response.ok) throw Error();
  const info = await response.json();
  if (info.authenticated === false) return null;
  if (info.authenticated !== true || !info.csrf || !Number.isFinite(Date.parse(info.expires_at)))
    throw Error();
  return info;
}

export function createClient(
  session: Session,
  active: () => boolean,
  end: (reason: "expired" | "logout" | "denied") => void,
) {
  let deadline = Date.parse(session.expires_at);
  let checking: Promise<boolean> | undefined;
  let signingOut = false;
  const journal = journalReads(
    () => active() && !checking && !signingOut && Date.now() < deadline,
    async () => (await rpc("goal_get", {})).data,
  );

  // A timer, a foreground event and a save can all wake up together. Ask the
  // server once and keep this editor bound to the login that opened it.
  function verify() {
    if (!active() || signingOut) return Promise.resolve(false);
    return (checking ??= getSession()
      .then((next) => {
        if (!active()) return false;
        if (next?.csrf !== session.csrf) {
          journal.clear();
          end("expired");
          return false;
        }
        deadline = Date.parse(next.expires_at);
        return true;
      })
      .finally(() => {
        checking = undefined;
      }));
  }

  async function post<T>(path: string, input: object, signal?: AbortSignal): Promise<Reply<T>> {
    try {
      const logout = path === "/api/logout";
      if (!logout && (checking || Date.now() >= deadline) && !(await verify()))
        return { error: true, status: 401, data: null };
      if (!active() || (signingOut && !logout)) return { error: true, status: 401, data: null };
      const response = await sessionFetch(
        path,
        {
          // Preserve the Origin header despite the page's no-referrer policy.
          method: "POST",
          mode: "same-origin",
          referrerPolicy: "same-origin",
          redirect: "error",
          cache: "no-store",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrf },
          body: JSON.stringify(input),
          ...(signal && { signal }),
        },
        logout || deadline - Date.now() <= 60000,
      );
      if (response.status === 401 || response.status === 403) {
        journal.clear();
        const denied = response.status === 403 && (await response.json()).error !== "csrf";
        if (active()) end(denied ? "denied" : "expired");
      }
      if (path === "/api/browser/profile_set" && (await profileFull(response)))
        return { error: true, status: 409, data: null, code: "full" };
      if (
        path === "/api/browser/friend_block" &&
        response.status === 409 &&
        (await response.json()).error === "removed"
      )
        return { error: true, status: 409, data: null, code: "removed" };
      if (!response.ok) return { error: true, status: response.status, data: null };
      const data = await response.json();
      if (!data || response.status !== 200 || !active()) throw Error();
      return { error: false, status: 200, data };
    } catch {
      return { error: true, status: 0, data: null };
    }
  }

  async function rpc<K extends keyof Methods>(
    operation: K,
    input: z.input<Methods[K]["input"]>,
    signal?: AbortSignal,
  ) {
    const invalidate =
      operation === "profile_set" || operation === "goal_set"
        ? journal.clear
        : ["meal_create", "meal_update", "meal_delete"].includes(operation)
          ? journal.clearPages
          : undefined;
    // Even a lost reply can mean the write committed. Discard reads made
    // before or during the change, including those for other dates.
    invalidate?.();
    const result = await post<z.output<Methods[K]["output"]>>("/api/browser/" + operation, input, signal);
    invalidate?.();
    return result;
  }

  return {
    friendsMode: session.friends,
    verify,
    journal,
    // Keep confirmed revocations across visits to Agents in this login.
    revokedConnections: new Set<string>(),
    expiresAt: () => deadline,
    rpc,
    async logout() {
      signingOut = true;
      journal.clear();
      try {
        // Let a pending session response set its cookie before clearing it.
        await checking?.catch(() => false);
        const result = await post<{ ok: true }>("/api/logout", {});
        if (!result.data?.ok) throw Error();
        end("logout");
      } finally {
        signingOut = false;
      }
      try {
        window.localStorage.setItem("calorie-logout", String(Date.now()));
        window.localStorage.removeItem("calorie-logout");
      } catch {
        // Tabs with storage disabled recheck the session when they become visible.
      }
    },
  };
}
export type Client = ReturnType<typeof createClient>;
