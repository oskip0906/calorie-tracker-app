import * as React from "react";
import { cx } from "./utils";

function Badge({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"span"> & {
  variant?: "default" | "secondary" | "outline" | "success" | "warning" | "destructive";
}) {
  return <span className={cx("teddy-badge", className)} data-variant={variant} {...props} />;
}

export {
  Badge,
};
