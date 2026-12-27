"use client";

import { Popover as Base } from "@base-ui/react/popover";
import { cx } from "./utils";

const Popover = Base.Root;
const PopoverTrigger = Base.Trigger;
const PopoverClose = Base.Close;

function PopoverTitle({ className, ...props }: Base.Title.Props) {
  return <Base.Title className={cx("teddy-title", className)} {...props} />;
}

function PopoverDescription({ className, ...props }: Base.Description.Props) {
  return <Base.Description className={cx("teddy-description", className)} {...props} />;
}

function PopoverContent({
  className,
  children,
  side = "bottom",
  align = "center",
  sideOffset = 8,
  ...props
}: Base.Popup.Props & Pick<Base.Positioner.Props, "side" | "align" | "sideOffset">) {
  return (
    <Base.Portal>
      <Base.Positioner className="teddy-positioner" side={side} align={align} sideOffset={sideOffset} collisionPadding={12}>
        <Base.Popup className={cx("teddy-popup teddy-popover", className)} {...props}>
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

export {
  Popover,
  PopoverTrigger,
  PopoverClose,
  PopoverTitle,
  PopoverDescription,
  PopoverContent,
};
