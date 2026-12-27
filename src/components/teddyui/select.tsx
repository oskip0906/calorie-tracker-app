"use client";

import { Select as Base } from "@base-ui/react/select";
import { Icon } from "./icon";
import { cx } from "./utils";

const Select = Base.Root;
const SelectGroup = Base.Group;

function SelectValue({ className, ...props }: Base.Value.Props) {
  return <Base.Value className={cx("teddy-select-value", className)} {...props} />;
}

function SelectLabel({ className, ...props }: Base.GroupLabel.Props) {
  return <Base.GroupLabel className={cx("teddy-group-label", className)} {...props} />;
}

function SelectSeparator({ className, ...props }: Base.Separator.Props) {
  return <Base.Separator className={cx("teddy-separator", className)} {...props} />;
}

function SelectTrigger({ className, children, ...props }: Base.Trigger.Props) {
  return (
    <Base.Trigger className={cx("teddy-control teddy-select-trigger", className)} {...props}>
      {children}
      <Base.Icon className="teddy-select-icon">
        <Icon name="chevrons-up-down" />
      </Base.Icon>
    </Base.Trigger>
  );
}

function SelectContent({ className, children, ...props }: Base.Popup.Props) {
  return (
    <Base.Portal>
      <Base.Positioner
        className="teddy-positioner"
        sideOffset={8}
        align="start"
        collisionPadding={12}
        alignItemWithTrigger={false}
      >
        <Base.Popup className={cx("teddy-popup teddy-select-popup", className)} {...props}>
          <Base.List className="teddy-list">{children}</Base.List>
        </Base.Popup>
      </Base.Positioner>
    </Base.Portal>
  );
}

function SelectItem({ className, children, ...props }: Base.Item.Props) {
  return (
    <Base.Item className={cx("teddy-item teddy-item-inset", className)} {...props}>
      <Base.ItemIndicator className="teddy-item-indicator">
        <Icon name="check" />
      </Base.ItemIndicator>
      <Base.ItemText>{children}</Base.ItemText>
    </Base.Item>
  );
}

export {
  Select,
  SelectGroup,
  SelectValue,
  SelectLabel,
  SelectSeparator,
  SelectTrigger,
  SelectContent,
  SelectItem,
};
