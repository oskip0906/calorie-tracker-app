import { useState, type ReactNode } from "react";
import { Button } from "@/components/teddyui/button";
import { Field, FieldError, FieldLabel } from "@/components/teddyui/field";
import { Icon, type IconName } from "@/components/teddyui/icon";
import { Skeleton } from "@/components/teddyui/skeleton";
import { Link, Text } from "@/components/teddyui/text";
import { authorizationTicket, providerName, signInFailed } from "./authorization.js";
import { limitAdvice, validZone } from "./format.js";
import { focus, Notice, PageTitle, ZoneInput, type Client } from "./ui.js";

type Setup = { db: Client; zone: string | null; denied?: boolean };
export type AccessState = "loading" | "login" | "expired" | "failed" | Setup;

type Props = { online: boolean; refresh: () => void };

export function Access({ access, ...props }: Props & { access: AccessState }) {
  if (access === "loading") return <Checking />;
  if (access === "failed") return <Unavailable {...props} />;
  if (access === "login" || access === "expired") return <SignIn expired={access === "expired"} {...props} />;
  return <FirstRun {...props} {...access} />;
}

function Panel({ title, intro, children }: { title: string; intro?: ReactNode; children: ReactNode }) {
  return (
    <section className="access">
      <PageTitle>{title}</PageTitle>
      {intro && <Text className="quiet">{intro}</Text>}
      {children}
    </section>
  );
}

const Privacy = () => (
  <Link className="access-privacy" href="/privacy.html">
    Privacy
  </Link>
);

function Checking() {
  return (
    <section className="access" aria-busy="true">
      <div className="teddy-sr-only">
        <PageTitle>Checking access…</PageTitle>
        <p role="status">Looking for your journal.</p>
      </div>
      <Skeleton style={{ height: 32, width: "50%" }} />
      <Skeleton style={{ height: 20 }} />
      <Skeleton style={{ height: 48 }} />
    </section>
  );
}

function Unavailable({ online, refresh }: Props) {
  return (
    <Panel title="Journal unavailable">
      <Notice kind="destructive">Couldn’t check access. Check your connection and try again.</Notice>
      <Button size="lg" disabled={!online} onClick={refresh}>
        Retry
      </Button>
      <Privacy />
    </Panel>
  );
}

const features: [IconName, string][] = [
  ["list", "Log foods, portions and calories in one list."],
  ["bar-chart", "See what’s left of your daily goal and review the last seven days."],
  ["link", "Let a chat agent add foods you confirm."],
];

function SignIn({ expired, online }: Props & { expired: boolean }) {
  const failed = signInFailed();
  const connecting = !!authorizationTicket();
  const title = expired ? "Session expired" : failed ? "Sign-in failed" : connecting ? "Connect agent" : "Sign in";
  return (
    <Panel
      title={title}
      intro={
        expired
          ? "Your session ended. Sign in again to open your journal."
          : connecting
            ? "Sign in to review the request. Agents can only access your journal after you approve."
            : "Open your private calorie journal."
      }
    >
      {failed && <Notice kind="destructive">Sign-in was canceled or unavailable.</Notice>}
      <Button size="lg" disabled={!online} onClick={() => location.assign("/api/login")}>
        Continue with {providerName()}
      </Button>
      {!expired && !connecting && (
        <ul className="features">
          {features.map(([icon, text]) => (
            <li key={icon}>
              <Icon name={icon} />
              {text}
            </li>
          ))}
        </ul>
      )}
      <Text className="quiet small">
        We only store an anonymous account ID, never your name, email, or photo. No ads or tracking.
      </Text>
      <Privacy />
    </Panel>
  );
}

function FirstRun({ db, denied, online, refresh }: Props & Setup) {
  const [zone, setZone] = useState(Intl.DateTimeFormat().resolvedOptions().timeZone);
  const [busy, setBusy] = useState(false);
  const [full, setFull] = useState(false);
  const [error, setError] = useState("");
  const [zoneError, setZoneError] = useState("");
  const locked = busy || !online;

  async function save() {
    if (locked || full) return;
    if (!validZone(zone)) {
      setZoneError("Choose a time zone from the list.");
      return focus("zone");
    }
    setBusy(true);
    setError("");
    const result = await db.rpc("profile_set", { timezone: zone });
    setBusy(false);
    if (!result.error) return refresh();
    if (result.code === "full") return setFull(true);
    setError(
      result.status === 429
        ? `Your time zone wasn’t saved. ${limitAdvice}`
        : "Could not save the time zone. Please retry.",
    );
  }

  async function leave() {
    if (locked) return;
    setBusy(true);
    setError("");
    try {
      await db.logout();
    } catch {
      setError("Could not sign out. Please retry.");
      setBusy(false);
    }
  }

  const end = (
    <>
      {error && <Notice kind="destructive">{error}</Notice>}
      <Button size="lg" variant="outline" disabled={locked} onClick={() => void leave()}>
        Sign out
      </Button>
    </>
  );

  if (denied)
    return (
      <Panel title="Access denied" intro="You don’t have access to this request.">
        <Button size="lg" disabled={locked} onClick={refresh}>
          Return to journal
        </Button>
        {end}
      </Panel>
    );
  if (full)
    return (
      <Panel
        title="Calorie Tracker is full"
        intro="New journals are unavailable right now. If you already have one, sign out and use that account."
      >
        {end}
      </Panel>
    );
  return (
    <Panel title="Time zone" intro="Groups foods by your local day and resets your daily goal at midnight.">
      <Field invalid={!!zoneError}>
        <FieldLabel className="teddy-sr-only">Time zone</FieldLabel>
        <ZoneInput
          value={zone}
          change={(next) => {
            setZone(next);
            setZoneError("");
          }}
        />
        <FieldError match={!!zoneError}>{zoneError}</FieldError>
      </Field>
      <Button size="lg" disabled={locked} onClick={() => void save()}>
        Continue
      </Button>
      {end}
    </Panel>
  );
}
