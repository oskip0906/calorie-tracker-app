"use client";

import * as React from "react";
import { Menu as Base } from "@base-ui/react/menu";
import { Icon } from "./icon";
import { Separator } from "./separator";
import { cx } from "./utils";

const DropdownMenu = Base.Root;
const DropdownMenuTrigger = Base.Trigger;
const DropdownMenuGroup = Base.Group;
const DropdownMenuRadioGroup = Base.RadioGroup;
const DropdownMenuSub = Base.SubmenuRoot;

function DropdownMenuLabel({ className, ...props }: Base.GroupLabel.Props) {
  return <Base.GroupLabel className={cx("teddy-group-label", className)} {...props} />;
}

function DropdownMenuShortcut({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cx("teddy-item-end teddy-shortcut", className)} {...props} />;
}

function DropdownMenuItem({
  className,
  variant = "default",
  ...props
}: Base.Item.Props & { variant?: "default" | "destructive" }) {
  return <Base.Item className={cx("teddy-item", className)} data-variant={variant} {...props} />;
}

function DropdownMenuCheckboxItem({ className, children, ...props }: Base.CheckboxItem.Props) {
  return (
    <Base.CheckboxItem className={cx("teddy-item teddy-item-inset", className)} {...props}>
      <Base.CheckboxItemIndicator className="teddy-item-indicator">
        <Icon name="check" />
      </Base.CheckboxItemIndicator>
      {children}
    </Base.CheckboxItem>
  );
}

function DropdownMenuRadioItem({ className, children, ...props }: Base.RadioItem.Props) {
  return (
    <Base.RadioItem className={cx("teddy-item teddy-item-inset", className)} {...props}>
      <Base.RadioItemIndicator className="teddy-item-indicator">
        <Icon name="dot" />
      </Base.RadioItemIndicator>
      {children}
    </Base.RadioItem>
  );
}

function DropdownMenuSubTrigger({ className, children, ...props }: Base.SubmenuTrigger.Props) {
  return (
    <Base.SubmenuTrigger className={cx("teddy-item", className)} {...props}>
      {children}
      <Icon name="chevron-right" className="teddy-item-end" />
    </Base.SubmenuTrigger>
  );
}

function DropdownMenuContent({
  className,
  children,
  side = "bottom",
  align = "start",
  sideOffset = 8,
  ...props
}: Base.Popup.Props & Pick<Base.Positioner.Props, "side" | "align" | "sideOffset">) {
  return (
    <Base.Portal>
      <Base.Positioner className="teddy-positioner" side={side} align={align} sideOffset={sideOffset} collisionPadding={12}>
        <Base.Popup className={cx("teddy-popup teddy-menu", className)} {...props}>
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

function DropdownMenuSubContent({
  className,
  children,
  side = "right",
  align = "start",
  sideOffset = 8,
  ...props
}: Base.Popup.Props & Pick<Base.Positioner.Props, "side" | "align" | "sideOffset">) {
  return (
    <Base.Portal>
      <Base.Positioner className="teddy-positioner" side={side} align={align} sideOffset={sideOffset} collisionPadding={12}>
        <Base.Popup className={cx("teddy-popup teddy-menu", className)} {...props}>
          {children}
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

const DropdownMenuSeparator = Separator;

export {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuGroup,
  DropdownMenuRadioGroup,
  DropdownMenuSub,
  DropdownMenuLabel,
  DropdownMenuShortcut,
  DropdownMenuItem,
  DropdownMenuCheckboxItem,
  DropdownMenuRadioItem,
  DropdownMenuSubTrigger,
  DropdownMenuContent,
  DropdownMenuSubContent,
  DropdownMenuSeparator,
};
