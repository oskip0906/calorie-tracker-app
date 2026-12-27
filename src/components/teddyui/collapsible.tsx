"use client";

import { Collapsible as Base } from "@base-ui/react/collapsible";
import { cx } from "./utils";

const Collapsible = Base.Root;

function CollapsibleTrigger({ className, ...props }: Base.Trigger.Props) {
  return <Base.Trigger className={cx("teddy-collapsible-trigger", className)} {...props} />;
}

function CollapsibleContent({ className, ...props }: Base.Panel.Props) {
  return <Base.Panel className={cx("teddy-collapsible-content", className)} {...props} />;
}

export {
  Collapsible,
  CollapsibleTrigger,
  CollapsibleContent,
};
