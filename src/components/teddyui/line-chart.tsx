"use client";

import * as React from "react";
import { cx } from "./utils";

export type Trend = "auto" | "up" | "down" | "flat";
export type LinePoint = {
  /** Shown while the point is active, such as "Mar 4". */
  label: string;
  value: number;
  /** A second line to measure against, such as money put in. */
  compare?: number;
};

const useIsomorphicLayoutEffect = typeof window === "undefined" ? React.useEffect : React.useLayoutEffect;

/**
 * The size of a plot, and the grid the style draws on. A style that sets `--chart-pixel` to a
 * length (like `4px`) gets lines made of blocks. Others get a normal line.
 */
function usePlot() {
  const ref = React.useRef<HTMLDivElement>(null);
  const [plot, setPlot] = React.useState({ width: 0, height: 0, pixel: 0 });
  useIsomorphicLayoutEffect(() => {
    const element = ref.current!;
    const measure = () => {
      const next = {
        width: element.clientWidth,
        height: element.clientHeight,
        pixel: parseFloat(getComputedStyle(element).getPropertyValue("--chart-pixel")) || 0,
      };
      setPlot((last) =>
        last.width === next.width && last.height === next.height && last.pixel === next.pixel ? last : next,
      );
    };
    measure();
    const resize = new ResizeObserver(measure);
    resize.observe(element);
    const restyle = new MutationObserver(measure);
    restyle.observe(document.documentElement, { attributeFilter: ["data-style"] });
    return () => {
      resize.disconnect();
      restyle.disconnect();
    };
  }, []);
  return [ref, plot] as const;
}

/** Moves along a row of points with the pointer or the arrow keys. */
function useScrub(count: number, onChange?: (index: number | null) => void) {
  const [active, setActive] = React.useState<number | null>(null);
  // Data can shrink while a point is active.
  const index = active === null || count === 0 ? null : Math.min(active, count - 1);
  const move = (next: number | null) => {
    if (next === index) return;
    setActive(next);
    onChange?.(next);
  };
  const point = (event: React.PointerEvent<HTMLElement>, slots: "points" | "bands") => {
    const box = event.currentTarget.getBoundingClientRect();
    const at = (event.clientX - box.left) / box.width;
    const next = slots === "points" ? Math.round(at * (count - 1)) : Math.floor(at * count);
    move(Math.max(0, Math.min(count - 1, next)));
  };
  return {
    index,
    props: (slots: "points" | "bands") => ({
      role: "slider",
      tabIndex: 0,
      "aria-valuemin": 0,
      "aria-valuemax": Math.max(0, count - 1),
      "aria-valuenow": index ?? Math.max(0, count - 1),
      onPointerDown: (event: React.PointerEvent<HTMLElement>) => point(event, slots),
      onPointerMove: (event: React.PointerEvent<HTMLElement>) => point(event, slots),
      onPointerLeave: () => move(null),
      onPointerCancel: () => move(null),
      onBlur: () => move(null),
      onKeyDown: (event: React.KeyboardEvent) => {
        const from = index ?? count - 1;
        const next = {
          ArrowLeft: from - 1,
          ArrowDown: from - 1,
          ArrowRight: from + 1,
          ArrowUp: from + 1,
          PageDown: from - 10,
          PageUp: from + 10,
          Home: 0,
          End: count - 1,
        }[event.key];
        if (event.key === "Escape" && index !== null) {
          event.stopPropagation();
          move(null);
        }
        if (next === undefined) return;
        event.preventDefault();
        move(Math.max(0, Math.min(count - 1, next)));
      },
    }),
  };
}

const trendOf = (values: number[], trend: Trend) => {
  if (trend !== "auto") return trend;
  const change = (values.at(-1) ?? 0) - (values[0] ?? 0);
  return change > 0 ? "up" : change < 0 ? "down" : "flat";
};

type Box = { width: number; height: number; pixel: number };
type Scale = { x: (index: number) => number; y: (value: number) => number };

function scaleFor(values: number[], count: number, { width, height, pixel }: Box, pad: number): Scale {
  const low = Math.min(...values);
  const high = Math.max(...values);
  const snap = (n: number) => (pixel ? Math.round(n / pixel) * pixel : n);
  return {
    x: (index) => snap(count < 2 ? width / 2 : (index / (count - 1)) * width),
    // A flat line sits in the middle.
    y: (value) => snap(high === low ? height / 2 : pad + (1 - (value - low) / (high - low)) * (height - 2 * pad)),
  };
}

/** The line and the area under it. With a pixel grid the line is a run of filled blocks. */
function draw(values: number[], scale: Scale, { width, height, pixel }: Box, dashed = false) {
  if (values.length === 0) return { line: "", area: "" };
  if (!pixel) {
    const points = values.map((value, i) => `${scale.x(i).toFixed(1)} ${scale.y(value).toFixed(1)}`);
    const line = values.length === 1 ? `M0 ${scale.y(values[0])}H${width}` : `M${points.join("L")}`;
    return { line, area: `${line}L${width} ${height}L0 ${height}Z` };
  }
  const columns = Math.max(1, Math.ceil(width / pixel));
  let line = "";
  let area = `M0 ${height}`;
  let previous: number | undefined;
  for (let column = 0; column < columns; column++) {
    const at = columns === 1 ? 0 : (column / (columns - 1)) * (values.length - 1);
    const left = Math.floor(at);
    const right = Math.min(left + 1, values.length - 1);
    const y = scale.y(values[left] + (values[right] - values[left]) * (at - left));
    // Reach towards the last block, so steep parts stay connected.
    const top = previous === undefined ? y : Math.min(y, previous + (y > previous ? pixel : 0));
    const bottom = previous === undefined ? y + pixel : Math.max(y + pixel, previous);
    if (!dashed || column % 4 < 2) line += `M${column * pixel} ${top}h${pixel}V${bottom}h-${pixel}Z`;
    area += `V${y + pixel}h${pixel}`;
    previous = y;
  }
  return { line, area: `${area}V${height}Z` };
}

function LineShape({ values, scale, box }: { values: number[]; scale: Scale; box: Box }) {
  const id = React.useId();
  const { line, area } = draw(values, scale, box);
  const { pixel, height } = box;
  return (
    <>
      <defs>
        {pixel ? (
          <pattern id={`${id}dots`} width={pixel * 2} height={pixel * 2} patternUnits="userSpaceOnUse">
            <path d={`M0 0h${pixel}v${pixel}H0ZM${pixel} ${pixel}h${pixel}v${pixel}h-${pixel}Z`} fill="currentColor" />
          </pattern>
        ) : (
          <pattern id={`${id}dots`} width="4" height="4" patternUnits="userSpaceOnUse">
            <circle cx="2" cy="2" r="0.9" fill="currentColor" />
          </pattern>
        )}
        <linearGradient id={`${id}fade`} gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="0" y2={height}>
          <stop offset="0" stopColor="white" />
          <stop offset="1" stopColor="white" stopOpacity={pixel ? 1 : 0} />
        </linearGradient>
        <mask id={`${id}mask`} maskUnits="userSpaceOnUse" x="0" y="0" width={box.width} height={height}>
          <rect width={box.width} height={height} fill={`url(#${id}fade)`} />
        </mask>
      </defs>
      <path className="teddy-chart-area" d={area} fill={`url(#${id}dots)`} mask={`url(#${id}mask)`} />
      <path className="teddy-chart-line" data-blocks={pixel ? "" : undefined} d={line} />
    </>
  );
}

/** Round numbers inside the range, for the axis. */
function ticksFor(low: number, high: number) {
  if (high === low) return [low];
  const rough = (high - low) / 3;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 5, 10].map((n) => n * power).find((n) => n >= rough)!;
  const ticks = [];
  for (let tick = Math.ceil(low / step) * step; tick <= high; tick += step) ticks.push(tick);
  return ticks;
}

/**
 * One value over time. Drag, hover or use the arrow keys to read a point. `onActiveChange` gives you
 * that point's index, so a balance above the chart can follow along.
 */
function LineChart({
  className,
  data,
  label,
  compareLabel,
  trend = "auto",
  height = 220,
  format = (value) => value.toLocaleString("en-US"),
  showAxis = false,
  markerIndex,
  markerLabel,
  onActiveChange,
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  data: LinePoint[];
  /** What the line shows, such as "Net worth". */
  label: string;
  /** Names the `compare` line. */
  compareLabel?: string;
  /** Sets the color. "auto" compares the last value with the first. */
  trend?: Trend;
  height?: number;
  format?: (value: number) => string;
  /** Adds a few round values beside the plot. */
  showAxis?: boolean;
  /** Optional vertical reference marker index (e.g., "Today"). */
  markerIndex?: number;
  markerLabel?: string;
  onActiveChange?: (index: number | null) => void;
}) {
  const [ref, box] = usePlot();
  const { index, props: scrub } = useScrub(data.length, onActiveChange);
  const values = data.map((point) => point.value);
  const hasCompare = data.length > 0 && data.every((point) => point.compare !== undefined);
  const compare = hasCompare ? data.map((point) => point.compare!) : [];
  const all = [...values, ...compare];
  const scale = scaleFor(all, data.length, box, 12);
  const read = data[index ?? data.length - 1];
  const describe = (point: LinePoint) =>
    `${point.label}: ${format(point.value)}` +
    (hasCompare ? `, ${compareLabel ?? "compared with"} ${format(point.compare!)}` : "");
  const active = index === null ? null : data[index];
  const ready = box.width > 0 && data.length > 0;

  return (
    <div
      className={cx("teddy-chart", className)}
      data-trend={trendOf(values, trend)}
      data-axis={showAxis ? "" : undefined}
      {...props}
    >
      <div
        ref={ref}
        className="teddy-chart-plot"
        style={{ height }}
        aria-label={label}
        aria-valuetext={read ? describe(read) : "No data"}
        {...scrub("points")}
      >
        {ready && (
          <>
            {showAxis &&
              ticksFor(Math.min(...all), Math.max(...all)).map((tick) => (
                <div key={tick} className="teddy-chart-tick" style={{ top: scale.y(tick) }}>
                  <span>{format(tick)}</span>
                </div>
              ))}
            <svg width={box.width} height={box.height} aria-hidden="true">
              {hasCompare && (
                <path
                  className="teddy-chart-compare"
                  data-blocks={box.pixel ? "" : undefined}
                  d={draw(compare, scale, box, true).line}
                />
              )}
              <LineShape values={values} scale={scale} box={box} />
            </svg>
            {markerIndex !== undefined && markerIndex >= 0 && markerIndex < data.length && (
              <div
                className="teddy-chart-marker"
                style={{ left: scale.x(markerIndex) }}
                aria-hidden="true"
              >
                {markerLabel && <span>{markerLabel}</span>}
              </div>
            )}
            {active && (
              <>
                <div className="teddy-chart-cursor" style={{ left: scale.x(index!) }} />
                <div
                  className="teddy-chart-dot"
                  style={{ left: scale.x(index!), top: scale.y(active.value) + box.pixel / 2 }}
                />
                <ChartTip at={scale.x(index!) / box.width}>
                  <strong>{format(active.value)}</strong>
                  {hasCompare && (
                    <span>
                      {compareLabel} {format(active.compare!)}
                    </span>
                  )}
                  <span>{active.label}</span>
                </ChartTip>
              </>
            )}
          </>
        )}
      </div>
      {data.length > 1 && (
        <div className="teddy-chart-range" aria-hidden="true">
          <span>{data[0].label}</span>
          <span>{data.at(-1)!.label}</span>
        </div>
      )}
      {hasCompare && (
        <div className="teddy-chart-legend">
          <span>
            <i className="teddy-chart-key" />
            {label}
          </span>
          <span>
            <i className="teddy-chart-key" data-compare="" />
            {compareLabel}
          </span>
        </div>
      )}
    </div>
  );
}

/** Follows the active point and leans inward at the edges, so it never leaves the chart. `at` is 0 to 1. */
function ChartTip({ at, children }: { at: number; children: React.ReactNode }) {
  return (
    <div className="teddy-chart-tip" style={{ left: `${at * 100}%`, translate: `${at * -100}% 0` }} aria-hidden="true">
      {children}
    </div>
  );
}

export { LineChart, LineShape, ChartTip, usePlot, useScrub, scaleFor, trendOf };
