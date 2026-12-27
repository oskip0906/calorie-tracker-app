import { useEffect, useState, type ReactNode } from "react";
import { Button } from "@/components/teddyui/button";
import { Field, FieldDescription, FieldError, FieldLabel } from "@/components/teddyui/field";
import { Kbd } from "@/components/teddyui/kbd";
import { Heading, Link } from "@/components/teddyui/text";
import { toast } from "@/components/teddyui/toast";
import { ToggleGroup, ToggleGroupItem } from "@/components/teddyui/toggle-group";
import type { Theme } from "./appearance.js";
import { providerName } from "./authorization.js";
import { limitAdvice, validZone } from "./format.js";
import { usePhone } from "./hooks.js";
import type { Appearance } from "./Shell.js";
import { Confirm, focus, Notice, PageHead, PageTitle, ZoneInput, type Client } from "./ui.js";

const themes: [Theme, string][] = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

const shortcuts = [
  ["N", "Add food"],
  ["[", "Previous day or week"],
  ["]", "Next day or week"],
  ["T", "Go to today"],
];

function Row({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <section className="setting">
      <div>
        <Heading level={2} size={4}>
          {title}
        </Heading>
        {note && <p className="quiet small">{note}</p>}
      </div>
      <div className="setting-control">{children}</div>
    </section>
  );
}

type Props = {
  db: Client;
  zone: string;
  online: boolean;
  changeZone: (zone: string) => void;
  appearance: Appearance;
};

export function Settings({ db, zone, online, changeZone, appearance: { theme, setTheme } }: Props) {
  const phone = usePhone();
  const [nextZone, setNextZone] = useState(zone);
  const [confirm, setConfirm] = useState<"zone" | "leave" | null>(null);
  const [error, setError] = useState("");
  const [zoneError, setZoneError] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => setNextZone(zone), [zone]);

  async function saveZone() {
    const saved = await db.rpc("profile_set", { timezone: nextZone });
    if (saved.status === 429) return setError(`Your time zone wasn’t changed. ${limitAdvice}`);
    const profile = saved.error ? saved : await db.rpc("profile_get", {});
    if (profile.error || !profile.data.timezone)
      return setError("Could not confirm the time zone update. Reload and check your settings.");
    changeZone(profile.data.timezone);
    setNextZone(profile.data.timezone);
    toast({ title: "Time zone updated.", variant: "success" });
    focus("zone");
  }
  async function apply() {
    if (busy || !online) return;
    setBusy(true);
    setError("");
    try {
      if (confirm === "zone") await saveZone();
      else await db.logout();
    } catch {
      setError("Could not sign out. Please retry.");
    }
    setBusy(false);
    setConfirm(null);
  }

  return (
    <>
      <PageHead
        title={<PageTitle>Settings</PageTitle>}
        sub={`Signed in with ${providerName()}`}
        nav={null}
        actions={
          <Button id="sign-out" variant="outline" disabled={busy || !online} onClick={() => setConfirm("leave")}>
            Sign out
          </Button>
        }
      />
      {error && <Notice kind="destructive">{error}</Notice>}
      <Field className="setting" invalid={!!zoneError}>
        <div>
          <FieldLabel>Time zone</FieldLabel>
          <FieldDescription>Groups foods by local day and resets your daily goal at midnight.</FieldDescription>
        </div>
        <div className="setting-control">
          <div className="copy-row">
            <ZoneInput
              value={nextZone}
              change={(next) => {
                setNextZone(next);
                setZoneError("");
              }}
            />
            <Button
              id="change-zone"
              disabled={busy || !online || zone === nextZone}
              onClick={() => {
                if (validZone(nextZone)) return setConfirm("zone");
                setZoneError("Choose a time zone from the list.");
                focus("zone");
              }}
            >
              Change
            </Button>
          </div>
          <FieldError match={!!zoneError}>{zoneError}</FieldError>
        </div>
      </Field>
      <Row title="Theme">
        <ToggleGroup
          aria-label="Theme"
          value={[theme]}
          onValueChange={([next]) => next && setTheme(next as Theme)}
        >
          {themes.map(([value, label]) => (
            <ToggleGroupItem key={value} value={value}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </Row>
      {!phone && (
        <Row title="Keyboard shortcuts">
          <dl className="shortcuts">
            {shortcuts.map(([key, label]) => (
              <div key={key}>
                <dt>
                  <Kbd>{key}</Kbd>
                </dt>
                <dd>{label}</dd>
              </div>
            ))}
          </dl>
        </Row>
      )}
      <Row title="Privacy" note="Only your account ID is stored. No ads or tracking.">
        <Link href="/privacy.html">Read the privacy notice</Link>
      </Row>
      {confirm === "zone" && (
        <Confirm
          title="Change time zone?"
          description={`${zone} → ${nextZone}. Logged foods may move to another day and totals may change.`}
          action={busy ? "Updating…" : "Change time zone"}
          busy={busy}
          disabled={!online}
          cancel={() => setConfirm(null)}
          confirm={() => void apply()}
        />
      )}
      {confirm === "leave" && (
        <Confirm
          title="Sign out?"
          description="Connected agents stay active."
          action={busy ? "Signing out…" : "Sign out"}
          busy={busy}
          disabled={!online}
          cancel={() => setConfirm(null)}
          confirm={() => void apply()}
        />
      )}
    </>
  );
}
