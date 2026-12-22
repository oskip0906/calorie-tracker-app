import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, getSession, type Session } from "./api.js";
import { Icon } from "./Icon.js";
import { Notice } from "./ui.js";
import { Start, restorePairing, type Access } from "./Access.js";
import { Journal } from "./Journal.js";
import { useAppearance } from "./appearance.js";
import tomato from "./favicon.svg?no-inline";
import "../styles/base.css";

restorePairing();

function App() {
  const [access, setAccess] = useState<Access>("loading");
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  const { theme, setTheme, dark } = useAppearance();
  const switchTheme = dark ? "Switch to light theme" : "Switch to dark theme";
  const [online, setOnline] = useState(navigator.onLine);
  const generation = useRef(0);
  const active = useRef<Session | null>(null);
  const expiry = useRef<number | undefined>(undefined);

  const invalidate = useCallback((expired = true) => {
    generation.current++;
    active.current = null;
    clearTimeout(expiry.current);
    history.replaceState(null, "", "/");
    setAccess(expired ? "expired" : "login");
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
        setAccess("login");
        return;
      }
      const remaining = Date.parse(session.expires_at) - Date.now();
      if (remaining <= 0) return invalidate();
      active.current = session;
      expiry.current = window.setTimeout(invalidate, remaining);
      const db = createClient(
        session,
        () => version === generation.current,
        (reason) => {
          if (reason !== "denied") return invalidate(reason === "expired");
          history.replaceState(null, "", "/");
          setAccess({ db, zone: null, denied: true });
        },
      );
      const profile = await db.rpc("profile_get", {});
      if (version !== generation.current || profile.status === 403) return;
      if (profile.error) throw Error();
      setAccess({ db, zone: profile.data.timezone });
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
      if (event.key === "calorie-logout" && event.newValue && active.current) invalidate(false);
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
        className="skip"
        onClick={(e) => {
          e.preventDefault();
          document.getElementById("app")?.focus();
        }}
      >
        Skip to content
      </a>
      <header>
        <div className="wrap">
          <span className="brand">
            <img src={tomato} width="37" height="37" alt="" />
            Calorie Tracker
          </span>
          <div id="navigation" ref={setNavigation} />
          <button
            className="icon"
            aria-label={switchTheme}
            title={switchTheme}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            <Icon name={dark ? "noon" : "night"} />
          </button>
        </div>
      </header>
      <main className="wrap" id="app" tabIndex={-1}>
        {typeof access === "object" && access.zone && navigation ? (
          <Journal
            db={access.db}
            initialZone={access.zone}
            online={online}
            navigation={navigation}
            theme={theme}
            setTheme={setTheme}
          />
        ) : (
          <>
            {!online && <Notice kind="warn">You’re offline. Reconnect to continue.</Notice>}
            <Start
              key={typeof access === "string" ? access : access.denied ? "denied" : "zone"}
              access={access}
              online={online}
              refresh={check}
            />
          </>
        )}
      </main>
    </>
  );
}

createRoot(document.getElementById("root")!).render(<App />);
