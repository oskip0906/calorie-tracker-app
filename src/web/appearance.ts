import { useEffect, useLayoutEffect, useState } from "react";

export type Theme = "system" | "light" | "dark";
const key = "calorie-theme";

function preference(): Theme {
  try {
    const saved = localStorage.getItem(key);
    if (saved === "dark" || saved === "light") return saved;
  } catch {
    // A private window may disallow storage.
  }
  return "system";
}

export function useAppearance() {
  const [theme, select] = useState(preference);
  const [media] = useState(() => matchMedia("(prefers-color-scheme: dark)"));
  const [systemDark, setDark] = useState(media.matches);
  const dark = theme === "system" ? systemDark : theme === "dark";
  useLayoutEffect(() => {
    document.documentElement.dataset.theme = dark ? "dark" : "light";
  }, [dark]);

  useEffect(() => {
    const change = () => setDark(media.matches);
    const sync = (event: StorageEvent) => {
      if (event.key === key) select(preference());
    };
    media.addEventListener("change", change);
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", change);
      window.removeEventListener("storage", sync);
    };
  }, [media]);

  function setTheme(next: Theme) {
    select(next);
    try {
      if (next === "system") localStorage.removeItem(key);
      else localStorage.setItem(key, next);
    } catch {
      // The selection still works in this tab.
    }
  }
  return { theme, setTheme, dark };
}
