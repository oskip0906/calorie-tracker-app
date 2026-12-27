import * as React from "react";
import { cx } from "./utils";

/** One number with its name. Put an `Amount` in `value` and a `Change` or a note in `detail`. */
function Stat({
  className,
  label,
  value,
  detail,
  size = "default",
  ...props
}: Omit<React.ComponentProps<"div">, "children"> & {
  label: React.ReactNode;
  value: React.ReactNode;
  detail?: React.ReactNode;
  size?: "default" | "lg";
}) {
  return (
    <div className={cx("teddy-stat", className)} data-size={size} {...props}>
      <div className="teddy-stat-label">{label}</div>
      <div className="teddy-stat-value">{value}</div>
      {detail && <div className="teddy-stat-detail">{detail}</div>}
    </div>
  );
}

function StatGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-stat-group", className)} {...props} />;
}

export { Stat, StatGroup };
