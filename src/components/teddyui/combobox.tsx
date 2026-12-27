"use client";

import { Combobox as Base } from "@base-ui/react/combobox";
import { Icon } from "./icon";
import { cx } from "./utils";

const Combobox = Base.Root;
const ComboboxGroup = Base.Group;
const ComboboxCollection = Base.Collection;
const ComboboxValue = Base.Value;

function ComboboxList({ className, ...props }: Base.List.Props) {
  return <Base.List className={cx("teddy-list", className)} {...props} />;
}

function ComboboxEmpty({ className, ...props }: Base.Empty.Props) {
  return <Base.Empty className={cx("teddy-list-empty", className)} {...props} />;
}

function ComboboxLabel({ className, ...props }: Base.GroupLabel.Props) {
  return <Base.GroupLabel className={cx("teddy-group-label", className)} {...props} />;
}

function ComboboxSeparator({ className, ...props }: Base.Separator.Props) {
  return <Base.Separator className={cx("teddy-separator", className)} {...props} />;
}

function ComboboxInput({ className, ...props }: Base.Input.Props) {
  return (
    <Base.InputGroup className={cx("teddy-control teddy-input-group", typeof className === "string" ? className : undefined)}>
      <Base.Input className="teddy-input-bare" {...props} />
      <Base.Clear className="teddy-input-action" aria-label="Clear selection">
        <Icon name="x" />
      </Base.Clear>
      <Base.Trigger className="teddy-input-action" aria-label="Open options">
        <Icon name="chevrons-up-down" />
      </Base.Trigger>
    </Base.InputGroup>
  );
}

/** Multi-select input. Put `ComboboxChip`s and a `ComboboxChipsInput` inside. Use with `<Combobox multiple>`. */
function ComboboxChips({ className, ...props }: Base.Chips.Props) {
  return (
    <Base.InputGroup className="teddy-control teddy-chips-group">
      <Base.Chips className={cx("teddy-chips", className)} {...props} />
    </Base.InputGroup>
  );
}

function ComboboxChip({ className, children, ...props }: Base.Chip.Props) {
  return (
    <Base.Chip className={cx("teddy-chip", className)} {...props}>
      {children}
      <Base.ChipRemove className="teddy-chip-remove" aria-label="Remove">
        <Icon name="x" />
      </Base.ChipRemove>
    </Base.Chip>
  );
}

function ComboboxChipsInput({ className, ...props }: Base.Input.Props) {
  return <Base.Input className={cx("teddy-input-bare", className)} {...props} />;
}

function ComboboxItem({ className, children, ...props }: Base.Item.Props) {
  return (
    <Base.Item className={cx("teddy-item teddy-item-inset", className)} {...props}>
      <Base.ItemIndicator className="teddy-item-indicator">
        <Icon name="check" />
      </Base.ItemIndicator>
      {children}
    </Base.Item>
  );
}

function ComboboxContent({ className, ...props }: Base.Popup.Props) {
  return (
    <Base.Portal>
      <Base.Positioner className="teddy-positioner" sideOffset={8} align="start" collisionPadding={12}>
        <Base.Popup className={cx("teddy-popup teddy-select-popup", className)} {...props} />
      </Base.Positioner>
    </Base.Portal>
  );
}

export {
  Combobox,
  ComboboxGroup,
  ComboboxCollection,
  ComboboxValue,
  ComboboxList,
  ComboboxEmpty,
  ComboboxLabel,
  ComboboxSeparator,
  ComboboxInput,
  ComboboxChips,
  ComboboxChip,
  ComboboxChipsInput,
  ComboboxItem,
  ComboboxContent,
};
