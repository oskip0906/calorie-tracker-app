import * as React from "react";
import { cx } from "./utils";

function Kbd({ className, ...props }: React.ComponentProps<"kbd">) {
  return <kbd className={cx("teddy-kbd", className)} {...props} />;
}

export {
  Kbd,
};
