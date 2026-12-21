import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, type User } from "@supabase/supabase-js";
import { Icon } from "./Icon.js";
import { Heading, Notice, type Client } from "./ui.js";
import { Start } from "./Access.js";
import { Journal } from "./Journal.js";
import "../styles/base.css";

type Access = "loading" | "start" | "failed" | "incomplete" | { user: User; zone: string };
function App({ db }: { db: Client }) {
  const [access, setAccess] = useState<Access>("loading");
  const [lost, setLost] = useState(false);
  const [online, setOnline] = useState(navigator.onLine);
  const generation = useRef(0);
  const identity = useRef<string | null>(null);
  const check = useCallback(async () => {
    const version = ++generation.current;
    setAccess("loading");
    try {
      const { data, error } = await db.auth.getSession();
      if (error) throw error;
      if (version !== generation.current) return;
      if (!data.session) {
        setAccess("start");
        return;
      }
      const user = await db.auth.getUser();
      if (user.error || !user.data.user) throw Error();
      const profile = await db.from("profiles").select("timezone").maybeSingle();
      if (profile.error) throw Error();
      if (version !== generation.current) return;
      identity.current = user.data.user.id;
      setAccess(profile.data ? { user: user.data.user, zone: profile.data.timezone } : "incomplete");
      setLost(false);
    } catch {
      if (version === generation.current) setAccess("failed");
    }
  }, [db]);
  useEffect(() => {
    void check();
    let expiry: number | undefined;
    const {
      data: { subscription },
    } = db.auth.onAuthStateChange((event, session) => {
      clearTimeout(expiry);
      if (event === "SIGNED_OUT") {
        generation.current++;
        identity.current = null;
        setAccess("start");
        setLost(true);
        history.replaceState(null, "", "/");
      } else if (session) {
        if (identity.current && session.user.id !== identity.current) {
          identity.current = null;
          setAccess("loading");
          setTimeout(() => void check());
        }
        if (session.expires_at)
          expiry = window.setTimeout(() => void check(), Math.max(0, session.expires_at * 1000 - Date.now()));
      }
    });
    const network = () => setOnline(navigator.onLine);
    window.addEventListener("offline", network);
    window.addEventListener("online", network);
    return () => {
      subscription.unsubscribe();
      clearTimeout(expiry);
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
    };
  }, [db, check]);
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
        ) : typeof access === "string" ? (
          <Start
            key={access}
            guest={access === "incomplete"}
            lost={lost}
            db={db}
            online={online}
            refresh={() => void check()}
          />
        ) : (
          <Journal
            key={access.user.id}
            db={db}
            user={access.user}
            initialZone={access.zone}
            online={online}
            refreshAccess={() => void check()}
          />
        )}
      </main>
    </>
  );
}

const root = createRoot(document.getElementById("root")!);
try {
  const { url, key } = await (await fetch("/api/config")).json();
  root.render(<App db={createClient(url, key, { auth: { detectSessionInUrl: false } })} />);
} catch {
  root.render(
    <main className="wrap">
      <Heading>History unavailable</Heading>
      <button onClick={() => location.reload()}>Retry</button>
    </main>,
  );
}
