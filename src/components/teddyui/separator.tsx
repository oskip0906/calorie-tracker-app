"use client";

import { Separator as Base } from "@base-ui/react/separator";
import { cx } from "./utils";

function Separator({ className, ...props }: Base.Props) {
  return <Base className={cx("teddy-separator", className)} {...props} />;
}

export {
  Separator,
};
