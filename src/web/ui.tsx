import { useLayoutEffect, useRef, type ReactNode } from "react";
import { estimate, timestamp, total, type Meal } from "../shared/meal.js";
import { Icon } from "./Icon.js";
import type { SupabaseClient } from "@supabase/supabase-js";

export type Client = SupabaseClient;
export function focus(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}
export function Heading({ children, right }: { children: ReactNode; right?: ReactNode }) {
  return (
    <div className="split pageHeading">
      <h1 tabIndex={-1} id="heading">
        {children}
      </h1>
      {right}
    </div>
  );
}
export function Notice({ children, kind = "" }: { children: ReactNode; kind?: "warn" | "bad" | "ok" | "" }) {
  return (
    <div className={"banner " + kind} role={kind === "bad" ? "alert" : undefined}>
      <Icon name={kind === "ok" ? "check" : kind ? "warn" : "info"} />
      <div>{children}</div>
    </div>
  );
}
export function Modal({
  title,
  children,
  cancel,
  busy = false,
  wide = false,
}: {
  title: string;
  children: ReactNode;
  cancel: () => void;
  busy?: boolean;
  wide?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);
  useLayoutEffect(() => {
    const dialog = ref.current!;
    dialog.scrollTop = 0;
    dialog.querySelector<HTMLElement>("[data-first],input:not(:disabled),button:not(:disabled)")?.focus();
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
    >
      <div className="stack">
        <h2 id="dialog-title">{title}</h2>
        {children}
      </div>
    </dialog>
  );
}
export function NumberLabel({ value, hero = false }: { value: number; hero?: boolean }) {
  const number = estimate(value).split(" ")[0]!;
  return (
    <span className={hero ? "amount" : "num"}>
      <span className="sr">about {number.slice(1)} kilocalories</span>
      {hero ? (
        <>
          <strong aria-hidden>{number}</strong>
          <b aria-hidden>kcal</b>
        </>
      ) : (
        <span aria-hidden>{estimate(value)}</span>
      )}
    </span>
  );
}
export function Items({ meal }: { meal: Meal }) {
  return (
    <div className="line stack tight">
      {meal.items.map((item, i) => (
        <div className="item" key={i}>
          <span>{item.food}</span>
          <small>{item.portion}</small>
          <NumberLabel value={item.kcal} />
        </div>
      ))}
      {meal.notes && (
        <p className="note">
          <Icon name="note" />
          {meal.notes}
        </p>
      )}
    </div>
  );
}
export function description(meal: Meal) {
  return meal.label + " — " + meal.items.map((i) => i.food).join(" & ");
}
export function Review({ meal, zone }: { meal: Meal; zone: string }) {
  return (
    <section className="stack tight">
      <h3>{description(meal)}</h3>
      <p className="sub">{timestamp(meal.occurred_at, zone)}</p>
      <Items meal={meal} />
      <div className="split line">
        <b>Estimate</b>
        <NumberLabel value={total(meal)} />
      </div>
    </section>
  );
}
export function ZoneField({ value, change }: { value: string; change: (zone: string) => void }) {
  return (
    <label className="label">
      Account time zone (IANA)
      <input list="zones" required value={value} onChange={(e) => change(e.target.value)} />
      <datalist id="zones">
        {["UTC", ...Intl.supportedValuesOf("timeZone")].map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      <small>This sets meal dates on all your devices.</small>
    </label>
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
export const warning =
  "Until you link an email, signing out or clearing browser data may permanently lock you out of this history.";
