import { useState } from "react";
import { Badge } from "@/components/teddyui/badge";
import { BarChart } from "@/components/teddyui/bar-chart";
import { Icon } from "@/components/teddyui/icon";
import { Item, ItemContent, ItemDescription, ItemEnd, ItemGroup, ItemTitle } from "@/components/teddyui/item";
import { Stat, StatGroup } from "@/components/teddyui/stat";
import { toast } from "@/components/teddyui/toast";
import type { Period } from "../shared/meal.js";
import { exportWeek } from "./exportWeek.js";
import { entryCount, kcal, kcalOrLess, pretty, shortDate } from "./format.js";
import { mealCount } from "./history.js";
import { usePhone } from "./hooks.js";
import { daySummary, weekSummary } from "./progress.js";
import { IconButton, type Client } from "./ui.js";

type Props = { data: Period; goal: number | null; current: string; open: (day: string) => void };

export function WeekSummary({ data, goal }: Pick<Props, "data" | "goal">) {
  const { average, logged } = weekSummary(data);
  const within = data.days.filter((d) => d.total_kcal !== null && goal !== null && d.total_kcal <= goal).length;
  return (
    <StatGroup className="week-summary" role="group" aria-label="7-day summary">
      <Stat
        label="Average per logged day"
        value={
          <>
            <span className="sum">{average === null ? "–" : kcal(average)}</span> <small>kcal</small>
          </>
        }
      />
      <Stat
        label="Total"
        value={
          <>
            {data.total_kcal === null ? "–" : kcal(data.total_kcal)} <small>kcal</small>
          </>
        }
        detail={entryCount(mealCount(data))}
      />
      <Stat label="Days logged" value={`${logged}/${data.days.length}`} />
      {goal !== null && logged > 0 && (
        <Stat label="Within goal" value={`${within}/${logged}`} detail={`Goal ${kcal(goal)} kcal`} />
      )}
    </StatGroup>
  );
}

export function WeekChart({ data, goal, current, open }: Props) {
  const phone = usePhone();
  const today = data.days.findIndex((d) => d.day === current);
  return (
    <BarChart
      className="week-chart"
      label="Calories by day"
      height={phone ? 180 : 304}
      data={data.days.map(({ day, total_kcal }) => ({
        label: pretty(day, shortDate),
        tick: pretty(day, { weekday: "short" }),
        value: total_kcal,
      }))}
      emptyLabel="Not logged"
      format={(value) => kcalOrLess(value) + " kcal"}
      highlight={today < 0 ? undefined : today}
      reference={goal === null ? null : { value: goal, label: "Goal " + kcal(goal) }}
      onSelect={(index) => open(data.days[index].day)}
    />
  );
}

export function WeekDays({ data, goal, current, open }: Props) {
  return (
    <ItemGroup className="week-days" role="list" aria-label="Days">
      {data.days.map(({ day, count, total_kcal }) => {
        const { difference, over } = daySummary(total_kcal, goal);
        return (
          <div role="listitem" key={day}>
            <Item
              id={"day-" + day}
              render={<button type="button" onClick={() => open(day)} />}
              data-empty={total_kcal === null || undefined}
            >
              <ItemContent>
                <ItemTitle>
                  <span className="teddy-sr-only">Open </span>
                  {pretty(day, shortDate)} {current === day && <Badge variant="secondary">Today</Badge>}
                </ItemTitle>
                {count > 0 && <ItemDescription>{entryCount(count)}</ItemDescription>}
              </ItemContent>
              <ItemEnd>
                {total_kcal === null ? (
                  <span className="quiet">Not logged</span>
                ) : (
                  <span className="mono">{kcalOrLess(total_kcal)} kcal</span>
                )}
                {difference !== null && (
                  <span className={over ? "week-diff over" : "week-diff"}>
                    {difference === "0" ? "At goal" : `${difference} ${over ? "over" : "under"}`}
                  </span>
                )}
              </ItemEnd>
              <Icon name="chevron-right" />
            </Item>
          </div>
        );
      })}
    </ItemGroup>
  );
}

export function ExportButton({ db, day, disabled }: { db: Client; day: string; disabled: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <IconButton
      id="export"
      icon="download"
      label="Export week as CSV"
      disabled={disabled || busy}
      onClick={async () => {
        setBusy(true);
        try {
          await exportWeek(db, day);
        } catch {
          toast({ title: "Export failed", description: "Nothing was downloaded. Try again.", variant: "destructive" });
        }
        setBusy(false);
      }}
    />
  );
}
