"use client";

import * as React from "react";
import { Calendar } from "./calendar";
import { Icon } from "./icon";
import { Popover, PopoverContent, PopoverTrigger } from "./popover";
import { cx } from "./utils";

type SingleCalendarProps = Extract<React.ComponentProps<typeof Calendar>, { mode: "single"; required?: false }>;
type DatePickerCalendarProps = Omit<SingleCalendarProps, "mode" | "selected" | "onSelect">;
type TriggerProps = Omit<React.ComponentProps<typeof PopoverTrigger>, "value" | "defaultValue" | "children">;

export type DatePickerProps = TriggerProps & {
  value?: Date;
  defaultValue?: Date;
  onValueChange?: (date: Date | undefined) => void;
  placeholder?: string;
  /** BCP 47 locale for the button text, such as "en-GB". */
  locale?: string;
  /** Days that cannot be picked. Same matchers as `Calendar`. */
  disabledDays?: DatePickerCalendarProps["disabled"];
  /** Earliest navigable month in the calendar. */
  startMonth?: Date;
  /** Latest navigable month in the calendar. */
  endMonth?: Date;
  /** Initial month shown when the popover opens. Defaults to the selected date. */
  defaultMonth?: Date;
  /** IANA time zone for the calendar and trigger label, such as "America/Toronto". */
  timeZone?: string;
  /** Horizontal alignment of the calendar popover relative to the trigger. */
  align?: React.ComponentProps<typeof PopoverContent>["align"];
  /** Side on which the calendar popover opens. */
  side?: React.ComponentProps<typeof PopoverContent>["side"];
  /** Extra props forwarded to `Calendar`. */
  calendarProps?: DatePickerCalendarProps;
  /** Custom trigger content. Replaces the default date label and calendar icon. */
  children?: React.ReactNode;
};

function DatePicker(allProps: DatePickerProps) {
  const {
    value,
    defaultValue,
    onValueChange,
    placeholder = "Pick a date",
    locale = "en-US",
    disabledDays,
    startMonth,
    endMonth,
    defaultMonth,
    timeZone,
    align = "start",
    side = "bottom",
    calendarProps,
    render,
    className,
    children,
    "aria-label": ariaLabel,
    ...props
  } = allProps;
  const [open, setOpen] = React.useState(false);
  const [thisYear] = React.useState(() => new Date().getFullYear());
  const [internal, setInternal] = React.useState(defaultValue);
  // `value={undefined}` is a controlled picker with no date, not an uncontrolled one.
  const date = "value" in allProps ? value : internal;
  const resolvedTimeZone = timeZone ?? calendarProps?.timeZone;
  const text = date?.toLocaleDateString(locale, { dateStyle: "medium", timeZone: resolvedTimeZone }) ?? placeholder;
  const content = children ?? (
    <>
      <span className="teddy-select-value" data-placeholder={date ? undefined : ""}>
        {text}
      </span>
      <Icon name="calendar" />
    </>
  );

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger
        render={render}
        className={render ? className : cx("teddy-control teddy-select-trigger", className)}
        aria-label={ariaLabel && `${ariaLabel}: ${text}`}
        {...props}
      >
        {content}
      </PopoverTrigger>
      <PopoverContent side={side} align={align} className="teddy-date-popover" aria-label="Choose a date">
        <Calendar
          captionLayout="dropdown"
          startMonth={new Date(thisYear - 25, 0)}
          endMonth={new Date(thisYear + 10, 11)}
          defaultMonth={date}
          autoFocus
          {...calendarProps}
          {...(startMonth !== undefined ? { startMonth } : {})}
          {...(endMonth !== undefined ? { endMonth } : {})}
          {...(defaultMonth !== undefined ? { defaultMonth } : {})}
          {...(timeZone !== undefined ? { timeZone } : {})}
          {...(disabledDays !== undefined ? { disabled: disabledDays } : {})}
          mode="single"
          selected={date}
          onSelect={(next: Date | undefined) => {
            setInternal(next);
            onValueChange?.(next);
            setOpen(false);
          }}
        />
      </PopoverContent>
    </Popover>
  );
}

export { DatePicker };
