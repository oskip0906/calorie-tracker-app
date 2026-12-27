"use client";

import { Autocomplete as Base } from "@base-ui/react/autocomplete";
import { cx } from "./utils";

const Autocomplete = Base.Root;
const AutocompleteGroup = Base.Group;
const AutocompleteCollection = Base.Collection;

function AutocompleteInput({ className, ...props }: Base.Input.Props) {
  return <Base.Input className={cx("teddy-control teddy-input", className)} {...props} />;
}

function AutocompleteItem({ className, ...props }: Base.Item.Props) {
  return <Base.Item className={cx("teddy-item", className)} {...props} />;
}

function AutocompleteList({ className, ...props }: Base.List.Props) {
  return <Base.List className={cx("teddy-list", className)} {...props} />;
}

function AutocompleteEmpty({ className, ...props }: Base.Empty.Props) {
  return <Base.Empty className={cx("teddy-list-empty", className)} {...props} />;
}

function AutocompleteLabel({ className, ...props }: Base.GroupLabel.Props) {
  return <Base.GroupLabel className={cx("teddy-group-label", className)} {...props} />;
}

function AutocompleteSeparator({ className, ...props }: Base.Separator.Props) {
  return <Base.Separator className={cx("teddy-separator", className)} {...props} />;
}

function AutocompleteContent({ className, ...props }: Base.Popup.Props) {
  return (
    <Base.Portal>
      <Base.Positioner className="teddy-positioner" sideOffset={8} align="start" collisionPadding={12}>
        <Base.Popup className={cx("teddy-popup teddy-select-popup", className)} {...props} />
      </Base.Positioner>
    </Base.Portal>
  );
}

export {
  Autocomplete,
  AutocompleteGroup,
  AutocompleteCollection,
  AutocompleteInput,
  AutocompleteItem,
  AutocompleteList,
  AutocompleteEmpty,
  AutocompleteLabel,
  AutocompleteSeparator,
  AutocompleteContent,
};
