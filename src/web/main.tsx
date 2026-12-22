import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, getSession, type Client, type Session } from "./api.js";
import { Icon } from "./Icon.js";
import { Heading, Notice } from "./ui.js";
import { Start } from "./Access.js";
import { Journal } from "./Journal.js";
import "../styles/base.css";

type Access = "loading" | "start" | "failed" | { db: Client; zone: string | null };

function App() {
  const [access, setAccess] = useState<Access>("loading");
  const [lost, setLost] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const generation = useRef(0);
  const active = useRef<Session | null>(null);
  const expiry = useRef<number | undefined>(undefined);

  const invalidate = useCallback(() => {
    generation.current++;
    active.current = null;
    clearTimeout(expiry.current);
    history.replaceState(null, "", "/");
    setAccess("start");
    setLost(true);
  }, []);

  const check = useCallback(async () => {
    const version = ++generation.current;
    active.current = null;
    clearTimeout(expiry.current);
    setAccess("loading");
    try {
      const session = await getSession();
      if (version !== generation.current) return;
      if (!session) {
        setAccess("start");
        return;
      }
      const remaining = Date.parse(session.expires_at) - Date.now();
      if (remaining <= 0) return invalidate();
      active.current = session;
      expiry.current = window.setTimeout(invalidate, remaining);
      const db = createClient(session, () => version === generation.current, invalidate);
      const profile = await db.rpc("profile_get", {});
      if (version !== generation.current) return;
      if (profile.error) throw Error();
      setAccess({ db, zone: profile.data.timezone });
      setLost(false);
    } catch {
      if (version === generation.current) {
        active.current = null;
        setAccess("failed");
      }
    }
  }, [invalidate]);

  useEffect(() => {
    void check();
    const storage = (event: StorageEvent) => {
      if (event.key === "calorie-logout") invalidate();
    };
    const network = () => setOnline(navigator.onLine);
    // Keep in-progress edits on a tab switch. A new login in another tab
    // has a different CSRF token, so an old editor cannot write to it.
    async function verify() {
      const current = active.current;
      if (!current || document.hidden) return;
      if (Date.parse(current.expires_at) <= Date.now()) return invalidate();
      if (!navigator.onLine) return;
      try {
        const session = await getSession();
        if (current === active.current && current.csrf !== session?.csrf) invalidate();
      } catch {
        // A network error alone does not establish session loss.
      }
    }
    window.addEventListener("storage", storage);
    window.addEventListener("online", network);
    window.addEventListener("online", verify);
    window.addEventListener("focus", verify);
    window.addEventListener("offline", network);
    window.addEventListener("pageshow", verify);
    document.addEventListener("visibilitychange", verify);
    return () => {
      generation.current++;
      active.current = null;
      clearTimeout(expiry.current);
      window.removeEventListener("storage", storage);
      window.removeEventListener("online", network);
      window.removeEventListener("online", verify);
      window.removeEventListener("focus", verify);
      window.removeEventListener("offline", network);
      window.removeEventListener("pageshow", verify);
      document.removeEventListener("visibilitychange", verify);
    };
  }, [check, invalidate]);

  return (
    <>
      <a
        href="#app"
        className="jump"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("app")?.focus();
        }}
      >
        Skip to content
      </a>
      <header className="bar">
        <div className="wrap split">
          <span className="brand">
            <span className="mark">
              <Icon name="book" />
            </span>
            Calorie Tracker
          </span>
          <div id="navigation" />
        </div>
      </header>
      <main className="wrap" id="app" tabIndex={-1}>
        {!online && <Notice kind="warn">Offline. Changes are disabled until you reconnect.</Notice>}
        {access === "loading" ? (
          <Heading>Checking access…</Heading>
        ) : access === "failed" ? (
          <div className="flow">
            <Heading>History unavailable</Heading>
            <button className="outline" onClick={() => void check()}>
              Retry
            </button>
          </div>
        ) : access === "start" || !access.zone ? (
          <Start
            key={access === "start" ? "login" : "setup"}
            db={access === "start" ? null : access.db}
            lost={lost}
            online={online}
            refresh={check}
          />
        ) : (
          <Journal db={access.db} initialZone={access.zone} online={online} />
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
