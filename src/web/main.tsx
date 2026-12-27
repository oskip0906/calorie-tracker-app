import { createRoot } from "react-dom/client";
import { useCallback, useEffect, useRef, useState } from "react";
import { CSPProvider } from "@base-ui/react/csp-provider";
import { Toaster } from "@/components/teddyui/toast";
import { TooltipProvider } from "@/components/teddyui/tooltip";
import { Access, type AccessState } from "./Access.js";
import { createClient, getSession } from "./api.js";
import { useAppearance } from "./appearance.js";
import { captureAuthorization } from "./authorization.js";
import { Journal } from "./Journal.js";
import { Shell } from "./Shell.js";
import { Notice } from "./ui.js";
import "../styles/app.css";

captureAuthorization();

function useOnline() {
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const network = () => setOnline(navigator.onLine);
    window.addEventListener("online", network);
    window.addEventListener("offline", network);
    return () => {
      window.removeEventListener("online", network);
      window.removeEventListener("offline", network);
    };
  }, []);
  return online;
}

// Owns the login. Every check gets a new generation, so a late reply from an
// earlier login can never restore it.
function useAccess() {
  const [access, setAccess] = useState<AccessState>("loading");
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
      if (!session) return setAccess("login");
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
    function verify() {
      if (!document.hidden && navigator.onLine) active.current?.();
    }
    const wake = ["online", "focus", "pageshow"];
    window.addEventListener("storage", storage);
    for (const event of wake) window.addEventListener(event, verify);
    document.addEventListener("visibilitychange", verify);
    return () => {
      generation.current++;
      active.current = null;
      clearTimeout(expiry.current);
      window.removeEventListener("storage", storage);
      for (const event of wake) window.removeEventListener(event, verify);
      document.removeEventListener("visibilitychange", verify);
    };
  }, [check, invalidate]);

  return { access, check };
}

function App() {
  const appearance = useAppearance();
  const online = useOnline();
  const { access, check } = useAccess();
  if (typeof access === "object" && access.zone)
    return <Journal db={access.db} initialZone={access.zone} online={online} appearance={appearance} />;
  return (
    <Shell appearance={appearance}>
      {!online && <Notice kind="warning">You’re offline. Reconnect to continue.</Notice>}
      <Access
        key={typeof access === "string" ? access : access.denied ? "denied" : "zone"}
        access={access}
        online={online}
        refresh={check}
      />
    </Shell>
  );
}

createRoot(document.getElementById("root")!).render(
  // The page's CSP refuses the style elements some popups would add.
  <CSPProvider disableStyleElements>
    <TooltipProvider>
      <App />
      <Toaster />
    </TooltipProvider>
  </CSPProvider>,
);
