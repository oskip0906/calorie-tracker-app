import type { z } from "zod";
import type { browser } from "../shared/operations.js";

type Methods = typeof browser;
type Reply<T> = { error: false; status: 200; data: T } | { error: true; status: number; data: null };

export type Session = { authenticated: true; csrf: string; expires_at: string };
export async function getSession(): Promise<Session | null> {
  const response = await fetch("/api/session", {
    cache: "no-store",
    mode: "same-origin",
    redirect: "error",
    signal: AbortSignal.timeout(12000),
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
  const deadline = Date.parse(session.expires_at);
  function valid() {
    if (!active()) return false;
    if (Date.now() < deadline) return true;
    end("expired");
    return false;
  }

  async function post<T>(path: string, input: object): Promise<Reply<T>> {
    if (!valid()) return { error: true, status: 401, data: null };
    try {
      const response = await fetch(path, {
        // Preserve the Origin header on same-origin POSTs despite the page's
        // no-referrer policy. The server rejects a missing or null origin.
        method: "POST",
        mode: "same-origin",
        referrerPolicy: "same-origin",
        redirect: "error",
        cache: "no-store",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": session.csrf },
        body: JSON.stringify(input),
        signal: AbortSignal.timeout(12000),
      });
      if (response.status === 401 || response.status === 403) {
        const denied = response.status === 403 && (await response.json()).error !== "csrf";
        if (active()) end(denied ? "denied" : "expired");
      }
      if (!response.ok) return { error: true, status: response.status, data: null };
      const data = await response.json();
      if (!data || response.status !== 200 || !valid()) throw Error();
      return { error: false, status: 200, data };
    } catch {
      return { error: true, status: 0, data: null };
    }
  }

  return {
    rpc<K extends keyof Methods>(operation: K, input: z.input<Methods[K]["input"]>) {
      return post<z.output<Methods[K]["output"]>>("/api/browser/" + operation, input);
    },
    async logout() {
      const result = await post<{ ok: true }>("/api/logout", {});
      if (!result.data?.ok) throw Error();
      end("logout");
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
