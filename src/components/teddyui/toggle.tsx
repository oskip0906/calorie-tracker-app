"use client";

import { Toggle as Base } from "@base-ui/react/toggle";
import { cx } from "./utils";

function Toggle({
  className,
  size = "default",
  ...props
}: Base.Props & { size?: "sm" | "default" | "lg" | "icon" }) {
  return (
    <Base className={cx("teddy-button", className)} data-variant="outline" data-toggle="" data-size={size} {...props} />
  );
}

export {
  Toggle,
};
