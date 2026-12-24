import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { local, total, type Meal } from "../shared/meal.js";
import { Icon } from "./Icon.js";
export type { Client } from "./api.js";

export const limitAdvice = "The app may be busy or you may have reached a usage limit. Try again later.";

export function focus(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

export function Heading({
  children,
  right,
  hidden = false,
}: {
  children: string;
  right?: ReactNode;
  hidden?: boolean;
}) {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    if (mounted.current) document.getElementById("heading")?.focus({ preventScroll: true });
    else mounted.current = true;
  }, [children]);
  if (hidden) {
    return (
      <h1 tabIndex={-1} id="heading" className="sr">
        {children}
      </h1>
    );
  }
  return (
    <div className="between title">
      <h1 tabIndex={-1} id="heading">
        {children}
      </h1>
      {right}
    </div>
  );
}

export function Notice({ children, kind = "" }: { children: ReactNode; kind?: "warn" | "bad" | "ok" | "" }) {
  const tone = kind === "warn" ? "warning" : kind === "bad" ? "error" : "";
  return (
    <div className={"notice " + tone} role={kind === "bad" ? "alert" : undefined}>
      {children}
    </div>
  );
}

type DialogProps = {
  title: string;
  children: ReactNode;
  actions: ReactNode;
  cancel: () => void;
  busy?: boolean;
  wide?: boolean;
};

type ConfirmProps = {
  children: ReactNode;
  className: string;
  disabled?: boolean;
} & ({ onClick: () => void; form?: never } | { form: string; onClick?: never });

// A new choice can appear under the finger that opened it. Touch clicks can
// both have detail 1, even when a mouse would report a double-click.
export function ConfirmButton({ children, className, disabled, onClick, form }: ConfirmProps) {
  const [ready, setReady] = useState(false);
  const spacePressed = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <button
      type={form ? "submit" : "button"}
      form={form}
      className={className}
      disabled={!ready || disabled}
      onKeyDown={(event) => {
        if (event.key === " " && !event.repeat) spacePressed.current = true;
      }}
      onBlur={() => {
        spacePressed.current = false;
      }}
      onKeyUp={(event) => {
        // Space activates a button on release, even if focus changed during a hold.
        if (event.key !== " ") return;
        if (!spacePressed.current) event.preventDefault();
        spacePressed.current = false;
      }}
      onClick={(event) => {
        if (event.detail > 1) event.preventDefault();
        else onClick?.();
      }}
    >
      {children}
    </button>
  );
}

export function Modal({ title, children, actions, cancel, busy = false, wide = false }: DialogProps) {
  const ref = useRef<HTMLDialogElement>(null);
  const body = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.scrollTop = 0;
    body.current!.scrollTop = 0;
    const initial = dialog.querySelector<HTMLElement>("[data-first]");
    if (initial) initial.focus();
    else dialog.querySelector("h2")?.focus({ preventScroll: true });
  }, [title]);

  return (
    <dialog
      className={wide ? "wide" : ""}
      ref={ref}
      aria-labelledby="dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) cancel();
      }}
      onKeyDown={(event) => {
        if (
          event.repeat &&
          ((event.key === "Enter" && !(event.target instanceof HTMLTextAreaElement)) ||
            (event.key === " " && event.target instanceof HTMLButtonElement))
        ) {
          event.preventDefault();
          return;
        }
        if (event.key !== "Tab") return;
        const stops = event.currentTarget.querySelectorAll<HTMLElement>(
          "button:enabled, input:enabled, textarea:enabled, select:enabled",
        );
        const first = stops[0],
          last = stops[stops.length - 1];
        if (!first || !last) {
          event.preventDefault();
        } else if (
          event.shiftKey &&
          (document.activeElement === first || document.activeElement?.id === "dialog-title")
        ) {
          event.preventDefault();
          last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first.focus();
        }
      }}
    >
      <div
        className="dialog-body stack"
        ref={body}
        onFocus={(event) => {
          // Browsers may only reveal the caret when tabbing into a textarea.
          if (event.target.matches("input, textarea, select, button:focus-visible")) {
            event.target.scrollIntoView({ block: "nearest" });
          }
        }}
      >
        <div className="between">
          <h2 id="dialog-title" tabIndex={-1}>
            {title}
          </h2>
          <button type="button" className="icon" aria-label="Close" disabled={busy} onClick={cancel}>
            <Icon name="close" />
          </button>
        </div>
        {children}
      </div>
      {/* Never turn a clicked button into the next step's submitter during its default action. */}
      <div className="actions" key={title}>
        {actions}
      </div>
    </dialog>
  );
}

export function pretty(
  day: string,
  options: Intl.DateTimeFormatOptions = {
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  },
) {
  return new Date(day + "T12:00Z").toLocaleDateString("en-US", { ...options, timeZone: "UTC" });
}

export function stamp(instant: string, zone: string, precise = false) {
  const { date, time, offset } = local(instant, zone);
  const rawSeconds = instant.match(/T\d\d:\d\d(:\d\d(?:\.\d+)?)/)?.[1] ?? "";
  const cleanSeconds = rawSeconds.replace(/\.0+$/, "");
  const timePart = precise && cleanSeconds !== ":00" ? `${time}${cleanSeconds}` : time;
  const zonePart = precise && zone !== "UTC" ? `${zone} (UTC${offset})` : zone;
  return `${pretty(date)} · ${timePart} ${zonePart}`;
}

export function kcal(value: number) {
  return Math.round(value).toLocaleString("en-US");
}

export function Estimate({ value }: { value: number }) {
  return (
    <span className="estimate">
      <span className="sr">About {kcal(value)} kilocalories</span>
      <span aria-hidden="true">
        ≈{kcal(value)} <small>kcal</small>
      </span>
    </span>
  );
}

export function Items({ meal, precise = false }: { meal: Meal; precise?: boolean }) {
  return (
    <>
      <div className="foods">
        {meal.items.map((item, i) => (
          <div key={i}>
            <span>{item.food}</span>
            <span className="muted">{item.portion}</span>
            <span>
              <span className="sr">Estimated </span>
              {precise ? item.kcal : kcal(item.kcal)} kcal
            </span>
          </div>
        ))}
      </div>
      {meal.notes && <p className="note muted">{meal.notes}</p>}
    </>
  );
}

export function Review({ meal, zone }: { meal: Meal; zone: string }) {
  return (
    <div className="stack tight">
      <h3>{meal.label}</h3>
      <p className="small">{stamp(meal.occurred_at, zone, true)}</p>
      <Items meal={meal} precise />
      <div className="between review-total">
        <b>Total</b>
        <Estimate value={total(meal)} />
      </div>
    </div>
  );
}

const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];
export function ZoneField({
  value,
  change,
  error,
  labeled = true,
}: {
  value: string;
  change: (zone: string) => void;
  error?: string;
  labeled?: boolean;
}) {
  return (
    <div className="stack tight">
      {labeled && <label htmlFor="zone">Time zone</label>}
      <input
        id="zone"
        list="zones"
        required
        value={value}
        placeholder="Search by city or UTC"
        autoComplete="off"
        spellCheck={false}
        aria-invalid={!!error}
        aria-describedby={error ? "zone-error" : undefined}
        onFocus={(e) => e.target.select()}
        onChange={(e) => change(e.target.value)}
      />
      <datalist id="zones">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      {error && (
        <Notice kind="bad">
          <span id="zone-error">{error}</span>
        </Notice>
      )}
    </div>
  );
}

export function validZone(zone: string) {
  try {
    new Intl.DateTimeFormat("en", { timeZone: zone });
    return zone === "UTC" || zone.includes("/");
  } catch {
    return false;
  }
}
