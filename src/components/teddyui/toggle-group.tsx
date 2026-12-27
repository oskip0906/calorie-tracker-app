"use client";

import { ToggleGroup as Base } from "@base-ui/react/toggle-group";
import { cx } from "./utils";

function ToggleGroup({ className, ...props }: Base.Props) {
  return <Base className={cx("teddy-toggle-group", className)} {...props} />;
}

export { Toggle as ToggleGroupItem } from "./toggle";

export {
  ToggleGroup,
};
