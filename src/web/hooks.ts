import { useEffect, useRef, useSyncExternalStore } from "react";

export function useMedia(query: string) {
  return useSyncExternalStore(
    (notify) => {
      const media = matchMedia(query);
      media.addEventListener("change", notify);
      return () => media.removeEventListener("change", notify);
    },
    () => matchMedia(query).matches,
    () => false,
  );
}

export const usePhone = () => useMedia("(max-width: 719px)");

// Single-key shortcuts for the page. They stay out of the way while someone is
// typing, or while a menu or dialog is open.
export function useShortcuts(shortcuts: Record<string, () => void>, enabled: boolean) {
  const latest = useRef(shortcuts);
  latest.current = shortcuts;
  useEffect(() => {
    if (!enabled) return;
    function press(event: KeyboardEvent) {
      if (event.defaultPrevented || event.repeat || event.metaKey || event.ctrlKey || event.altKey) return;
      if ((event.target as Element).closest("input, textarea, select, [contenteditable], [role=menu]")) return;
      // A toast is also a dialog to screen readers, so look for the library's popups instead.
      if (document.querySelector(".teddy-dialog, .teddy-positioner")) return;
      const run = latest.current[event.key.toLowerCase()];
      if (!run) return;
      event.preventDefault();
      run();
    }
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [enabled]);
}
