"use client";

import { Tooltip as Base } from "@base-ui/react/tooltip";
import { cx } from "./utils";

const TooltipProvider = Base.Provider;
const Tooltip = Base.Root;
const TooltipTrigger = Base.Trigger;

function TooltipContent({
  className,
  children,
  side = "top",
  align = "center",
  sideOffset = 8,
  ...props
}: Base.Popup.Props & Pick<Base.Positioner.Props, "side" | "align" | "sideOffset">) {
  return (
    <Base.Portal>
      <Base.Positioner className="teddy-positioner" side={side} align={align} sideOffset={sideOffset} collisionPadding={12}>
        <Base.Popup className={cx("teddy-tooltip", className)} {...props}>
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

export {
  TooltipProvider,
  Tooltip,
  TooltipTrigger,
  TooltipContent,
};
