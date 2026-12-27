const pending = "authorization-ticket";
const fragmentTicket = () => /^#authorize=([A-Za-z0-9_.-]{1,8192})$/.exec(location.hash)?.[1];

export const signInFailed = () => new URLSearchParams(location.search).get("signin") === "failed";

// The signed request is local to this tab. The provider only ever sees the
// normal sign-in callback. Never use a client-supplied return URL here.
export function captureAuthorization() {
  if (signInFailed()) return clearAuthorization();
  const ticket = fragmentTicket();
  if (!ticket) return;
  try {
    sessionStorage.setItem(pending, ticket);
    history.replaceState(history.state, "", location.pathname + location.search);
  } catch {
    // A signed-in user can still review the request from the fragment.
  }
}

export function authorizationTicket() {
  // Writes can fail even when storage is readable. Prefer the current request.
  const ticket = fragmentTicket();
  if (ticket) return ticket;
  try {
    return sessionStorage.getItem(pending) ?? "";
  } catch {
    return "";
  }
}

export function clearAuthorization() {
  try {
    sessionStorage.removeItem(pending);
  } catch {
    // Storage may be disabled.
  }
  if (location.hash.startsWith("#authorize=")) history.replaceState(history.state, "", "/");
}

export function providerName() {
  return (
    import.meta.env.VITE_PROVIDER_NAME?.trim() ||
    (location.hostname === "127.0.0.1" ? "local sign-in" : "OpenID Connect")
  );
}
