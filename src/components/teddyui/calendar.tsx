"use client";

import * as React from "react";
import { DayPicker, type DateRange } from "react-day-picker";
import { Icon } from "./icon";
import { cx } from "./utils";

const classNames = {
  months: "teddy-calendar-months",
  month: "teddy-calendar-month",
  month_caption: "teddy-calendar-caption",
  caption_label: "teddy-calendar-label",
  dropdowns: "teddy-calendar-dropdowns",
  dropdown_root: "teddy-calendar-dropdown",
  dropdown: "teddy-calendar-select",
  nav: "teddy-calendar-nav",
  button_previous: "teddy-calendar-nav-button",
  button_next: "teddy-calendar-nav-button",
  month_grid: "teddy-calendar-grid",
  weekday: "teddy-calendar-weekday",
  week_number: "teddy-calendar-weekday",
  day: "teddy-calendar-day",
  day_button: "teddy-calendar-day-button",
  today: "teddy-today",
  selected: "teddy-selected",
  outside: "teddy-outside",
  disabled: "teddy-disabled",
  hidden: "teddy-hidden",
  range_start: "teddy-range-start",
  range_middle: "teddy-range-middle",
  range_end: "teddy-range-end",
};

const chevrons = { left: "chevron-left", right: "chevron-right", up: "chevron-up", down: "chevron-down" } as const;

const components = {
  Chevron: ({ orientation = "left" }: { orientation?: keyof typeof chevrons }) => (
    <Icon name={chevrons[orientation]} />
  ),
};

/** Takes every react-day-picker prop. Set `mode` to "single", "multiple" or "range". */
function Calendar({ className, ...props }: React.ComponentProps<typeof DayPicker>) {
  return (
    <DayPicker
      showOutsideDays
      {...props}
      className={cx("teddy-calendar", className)}
      classNames={{ ...classNames, ...props.classNames }}
      components={{ ...components, ...props.components }}
    />
  );
}

export { Calendar, type DateRange };
