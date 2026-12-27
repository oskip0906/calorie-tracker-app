"use client";

import * as React from "react";
import { ChartTip, useScrub } from "./line-chart";
import { cx } from "./utils";

/**
 * One value per period. Hover or use the arrow keys to read a bar. Negative values hang below the
 * zero line. `highlight` picks out one bar, such as this month. A `null` value is a period with no
 * data, which is not the same as zero.
 */
function BarChart({
  className,
  data,
  label,
  highlight,
  height = 160,
  showLabels = true,
  format = (value) => value.toLocaleString("en-US"),
  emptyLabel = "No data",
  reference,
  onActiveChange,
  onSelect,
  ...props
}: Omit<React.ComponentProps<"div">, "children" | "onSelect"> & {
  /** `tick` is a shorter label for under the bar. It defaults to `label`. */
  data: { label: string; value: number | null; tick?: string }[];
  label: string;
  highlight?: number;
  height?: number;
  showLabels?: boolean;
  format?: (value: number) => string;
  /** Shown in place of a formatted value when a period is `null`. */
  emptyLabel?: string;
  /** Optional horizontal reference line (e.g., a budget target). */
  reference?: { value: number; label?: string } | null;
  onActiveChange?: (index: number | null) => void;
  onSelect?: (index: number) => void;
}) {
  const { index, props: scrub } = useScrub(data.length, onActiveChange);
  const values = data.map((bar) => bar.value ?? 0);
  const low = Math.min(0, ...values);
  const high = Math.max(0, ...values, reference?.value ?? 0);
  const span = high - low || 1;
  const show = (value: number | null) => (value === null ? emptyLabel : format(value));
  const picked = index ?? highlight;
  const read = data[index ?? highlight ?? data.length - 1];
  const scrubProps = scrub("bands");

  return (
    <div className={cx("teddy-chart teddy-bar-chart", className)} {...props}>
      <div
        className="teddy-chart-plot teddy-bars"
        style={{ height }}
        aria-label={label}
        aria-valuetext={read ? `${read.label}: ${show(read.value)}` : "No data"}
        {...scrubProps}
        onClick={() => {
          if (onSelect && index !== null) onSelect(index);
        }}
        onKeyDown={(event) => {
          scrubProps.onKeyDown(event);
          if (onSelect && (event.key === "Enter" || event.key === " ") && index !== null) {
            event.preventDefault();
            onSelect(index);
          }
        }}
      >
        {data.map((bar, i) => (
          <div key={i} className="teddy-bar-slot" data-track={low === 0 ? "" : undefined}>
            {bar.value !== null && bar.value !== 0 && (
              <div
                className="teddy-bar"
                data-negative={bar.value < 0 ? "" : undefined}
                data-dim={picked !== undefined && picked !== i ? "" : undefined}
                style={{
                  bottom: `${((Math.min(bar.value, 0) - low) / span) * 100}%`,
                  height: `${(Math.abs(bar.value) / span) * 100}%`,
                }}
              />
            )}
          </div>
        ))}
        {low < 0 && <div className="teddy-bar-zero" style={{ bottom: `${(-low / span) * 100}%` }} />}
        {reference != null && (
          <div
            className="teddy-bar-ref"
            style={{ bottom: `${((reference.value - low) / span) * 100}%` }}
            aria-hidden="true"
          >
            {reference.label && <span>{reference.label}</span>}
          </div>
        )}
        {index !== null && (
          <ChartTip at={(index + 0.5) / data.length}>
            <strong>{show(data[index].value)}</strong>
            <span>{data[index].label}</span>
          </ChartTip>
        )}
      </div>
      {showLabels && (
        <div className="teddy-bar-labels" aria-hidden="true">
          {data.map((bar, i) => (
            <span key={i}>{bar.tick ?? bar.label}</span>
          ))}
        </div>
      )}
    </div>
  );
}

export { BarChart };
