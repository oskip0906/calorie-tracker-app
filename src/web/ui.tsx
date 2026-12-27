import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
  type ReactNode,
} from "react";
import { Alert, AlertAction, AlertDescription } from "@/components/teddyui/alert";
import {
  AlertDialog,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/teddyui/alert-dialog";
import { Button, type ButtonProps } from "@/components/teddyui/button";
import {
  Combobox,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxInput,
  ComboboxItem,
  ComboboxList,
} from "@/components/teddyui/combobox";
import { Icon, type IconName } from "@/components/teddyui/icon";
import { Kbd } from "@/components/teddyui/kbd";
import { Heading } from "@/components/teddyui/text";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/teddyui/tooltip";
import { total, type Meal } from "../shared/meal.js";
import { kcal, stamp } from "./format.js";
export type { Client } from "./api.js";

export function focus(id: string) {
  requestAnimationFrame(() => document.getElementById(id)?.focus());
}

export function PageTitle({ children, page }: { children: ReactNode; page?: string }) {
  const mounted = useRef(false);
  const topic = page ?? children;
  // Announce a new page or access state, but not every date chosen from the toolbar.
  useLayoutEffect(() => {
    if (mounted.current) document.getElementById("heading")?.focus({ preventScroll: true });
    else mounted.current = true;
  }, [topic]);
  return (
    <Heading level={1} size={2} id="heading" tabIndex={-1}>
      {children}
    </Heading>
  );
}

// The same header on every page: title, optional date navigation, then actions.
export function PageHead({ title, sub, nav, actions }: Record<"title" | "sub" | "nav" | "actions", ReactNode>) {
  return (
    <div className="page-head">
      <div className="page-title">
        {title}
        {sub && <p className="page-sub">{sub}</p>}
      </div>
      {nav && <div className="page-nav">{nav}</div>}
      {actions && <div className="page-actions">{actions}</div>}
    </div>
  );
}

export function Notice({
  kind = "default",
  action,
  children,
  ...props
}: Omit<ComponentProps<"div">, "children"> & {
  kind?: "default" | "success" | "warning" | "destructive";
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <Alert variant={kind} {...props}>
      <AlertDescription>{children}</AlertDescription>
      {action && <AlertAction>{action}</AlertAction>}
    </Alert>
  );
}

export function IconButton({
  icon,
  label,
  shortcut,
  ...props
}: Omit<ButtonProps, "children"> & { icon: IconName; label: string; shortcut?: string }) {
  return (
    <Tooltip>
      <TooltipTrigger render={<Button size="icon" variant="ghost" aria-label={label} {...props} />}>
        <Icon name={icon} />
      </TooltipTrigger>
      <TooltipContent>
        {label} {shortcut && <Kbd>{shortcut}</Kbd>}
      </TooltipContent>
    </Tooltip>
  );
}

// A new choice can appear under the finger that opened it. Touch clicks can
// both have detail 1, even when a mouse would report a double-click.
export function ConfirmButton({ disabled, onClick, ...props }: Omit<ButtonProps, "onClick"> & { onClick: () => void }) {
  const [ready, setReady] = useState(false);
  const spacePressed = useRef(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setReady(true), 500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <Button
      {...props}
      disabled={!ready || !!disabled}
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
        else onClick();
      }}
    />
  );
}

type ConfirmProps = {
  title: string;
  description?: ReactNode;
  children?: ReactNode;
  /** The safe choice. It always has focus first. */
  keep?: string;
  action: string;
  destructive?: boolean;
  busy?: boolean;
  disabled?: boolean;
  cancel: () => void;
  confirm: () => void;
};

export function Confirm(props: ConfirmProps) {
  const { title, description, children, keep = "Cancel", action, destructive, busy = false, disabled } = props;
  return (
    <AlertDialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) props.cancel();
      }}
    >
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          {description && <AlertDialogDescription render={<div />}>{description}</AlertDialogDescription>}
        </AlertDialogHeader>
        {children}
        <AlertDialogFooter>
          <AlertDialogClose render={<Button variant="outline" disabled={busy} />}>{keep}</AlertDialogClose>
          {/* A new title is a new decision, so it waits again. */}
          <ConfirmButton
            key={title}
            variant={destructive ? "destructive" : "default"}
            disabled={busy || !!disabled}
            onClick={props.confirm}
          >
            {action}
          </ConfirmButton>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

export function Estimate({ value }: { value: number }) {
  return (
    <span className="estimate">
      <span className="teddy-sr-only">About {kcal(value)} kilocalories</span>
      <span aria-hidden="true">≈{kcal(value)}</span>
    </span>
  );
}

export function Review({ meal, zone }: { meal: Meal; zone: string }) {
  return (
    <div className="review">
      <strong>{meal.label}</strong>
      <span className="quiet mono">{stamp(meal.occurred_at, zone, true)}</span>
      <ul className="review-items">
        {meal.items.map((item, i) => (
          <li key={i}>
            <span>
              {item.food} <span className="quiet">{item.portion}</span>
            </span>
            <span className="mono">{item.kcal} kcal</span>
          </li>
        ))}
        <li className="review-total">
          <span>Total</span>
          <Estimate value={total(meal)} />
        </li>
      </ul>
      {meal.notes && <p className="note">{meal.notes}</p>}
    </div>
  );
}

const zones = ["UTC", ...Intl.supportedValuesOf("timeZone")];

// Goes inside a Field, which supplies the label and the error.
export function ZoneInput({ value, change }: { value: string; change: (zone: string) => void }) {
  // Browsers can report an older alias that is missing from their own list.
  const [items] = useState(() => (!value || zones.includes(value) ? zones : [value, ...zones]));
  return (
    <Combobox items={items} value={value || null} onValueChange={(next) => change(next ?? "")} autoHighlight>
      <ComboboxInput
        id="zone"
        placeholder="Search by city or UTC"
        spellCheck={false}
        onFocus={(event) => event.currentTarget.select()}
      />
      <ComboboxContent>
        <ComboboxEmpty>No time zone found.</ComboboxEmpty>
        <ComboboxList>
          {(zone: string) => (
            <ComboboxItem key={zone} value={zone}>
              {zone}
            </ComboboxItem>
          )}
        </ComboboxList>
      </ComboboxContent>
    </Combobox>
  );
}

