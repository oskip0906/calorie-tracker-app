import * as React from "react";
import { cx } from "./utils";

function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-skeleton", className)} aria-hidden {...props} />;
}

export {
  Skeleton,
};
