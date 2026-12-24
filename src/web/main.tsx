import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { createClient, getSession } from "./api.js";
import { Icon } from "./Icon.js";
import { Notice } from "./ui.js";
import { Start, captureAuthorization, type Access } from "./Access.js";
import { Journal } from "./Journal.js";
import { useAppearance } from "./appearance.js";
import tomato from "./favicon.svg?no-inline";
import "../styles/base.css";

captureAuthorization();

function App() {
  const [access, setAccess] = useState<Access>("loading");
  const [navigation, setNavigation] = useState<HTMLDivElement | null>(null);
  const { theme, setTheme, dark } = useAppearance();
  const switchTheme = dark ? "Switch to light theme" : "Switch to dark theme";
  const [online, setOnline] = useState(navigator.onLine);
  const generation = useRef(0);
  const active = useRef<(() => void) | null>(null);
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
      const db = createClient(
        session,
        () => version === generation.current,
        (reason) => {
          if (reason !== "denied") return invalidate(reason === "expired");
          history.replaceState(null, "", "/");
          setAccess({ db, zone: null, denied: true });
        },
      );
      function schedule() {
        clearTimeout(expiry.current);
        const remaining = db.expiresAt() - Date.now();
        const delay = remaining > 300_000 ? remaining - 15_000 : remaining;
        expiry.current = window.setTimeout(verify, Math.min(86400_000, Math.max(1000, delay)));
      }
      async function verify() {
        if (active.current !== verify) return;
        try {
          await db.verify();
        } catch {
          // Losing connectivity is not a refused grant. Hide expired private
          // data, but offer Retry instead of asking for another sign-in.
          if (active.current === verify && Date.now() >= db.expiresAt()) {
            generation.current++;
            active.current = null;
            setAccess("failed");
          }
        }
        if (active.current === verify) schedule();
      }
      active.current = verify;
      schedule();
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
    function verify() {
      if (!document.hidden && navigator.onLine) active.current?.();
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

  const signedIn = typeof access === "object" && !!access.zone;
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
            <img src={tomato} width="20" height="20" alt="" />
            Calorie Tracker
          </span>
          <div id="navigation" ref={setNavigation} />
          <button
            className="icon theme-toggle"
            aria-label={switchTheme}
            title={switchTheme}
            onClick={() => setTheme(dark ? "light" : "dark")}
          >
            <Icon name={dark ? "noon" : "night"} />
          </button>
        </div>
      </header>
      <main className={signedIn || access === "loading" ? "wrap" : "wrap wrap-access"} id="app" tabIndex={-1}>
        {signedIn && navigation ? (
          <Journal
            db={access.db}
            initialZone={access.zone!}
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
