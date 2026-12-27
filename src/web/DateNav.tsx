import { Button } from "@/components/teddyui/button";
import { DatePicker } from "@/components/teddyui/date-picker";
import { Icon } from "@/components/teddyui/icon";
import { longDate, monthDay, pretty, shortDate, toDate, toDay } from "./format.js";
import { shift } from "./history.js";
import { usePhone } from "./hooks.js";
import { IconButton, PageTitle } from "./ui.js";

export function DateTitle({ day, current, week }: { day: string; current: string; week: boolean }) {
  const phone = usePhone();
  return (
    <PageTitle page={week ? "week" : "day"}>
      <span className="teddy-sr-only">{week ? "History, " : "Food journal, "}</span>
      {week ? weekLabel(day) : day === current ? "Today" : pretty(day, phone ? shortDate : longDate)}
    </PageTitle>
  );
}

export function dateNote(day: string, current: string, week: boolean) {
  if (week) return day === current ? "Last 7 days" : day.slice(0, 4);
  if (day === current) return pretty(day, longDate);
  if (day === shift(current, -1)) return "Yesterday";
  if (day === shift(current, 1)) return "Tomorrow";
  return day.slice(0, 4);
}

export function weekLabel(day: string) {
  const start = shift(day, -6);
  const options = start.slice(0, 4) === day.slice(0, 4) ? monthDay : ({ ...monthDay, year: "numeric" } as const);
  return `${pretty(start, options)} – ${pretty(day, options)}`;
}

type Props = { day: string; current: string; week: boolean; select: (day: string) => void };

export const canStep = (day: string, step: number) =>
  step < 0 ? day >= shift("0001-01-07", -step) : day <= shift("9999-12-31", -step);

export function DateNav({ day, current, week, select }: Props) {
  const step = week ? 7 : 1;
  const unit = week ? "week" : "day";
  return (
    <>
      <div className="date-nav" role="group" aria-label={`Choose ${unit}`}>
        <IconButton
          icon="chevron-left"
          label={"Previous " + unit}
          shortcut="["
          disabled={!canStep(day, -step)}
          onClick={() => select(shift(day, -step))}
        />
        <DatePicker
          id="pick-date"
          align="center"
          aria-label={week ? "Choose end date" : "Choose date"}
          value={toDate(day)}
          calendarProps={{ today: toDate(current) }}
          // Choosing the shown day again clears it in the calendar. Here it means refresh.
          onValueChange={(next) => select(next ? toDay(next) : day)}
          render={<Button variant="ghost" />}
        >
          <Icon name="calendar" />
          {pretty(day, monthDay)}
        </DatePicker>
        <IconButton
          icon="chevron-right"
          label={"Next " + unit}
          shortcut="]"
          disabled={!canStep(day, step)}
          onClick={() => select(shift(day, step))}
        />
      </div>
      {day !== current && (
        <Button id="today" variant="outline" onClick={() => select(current)}>
          Today
        </Button>
      )}
    </>
  );
}
