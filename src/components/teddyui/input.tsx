"use client";

import * as React from "react";
import { Input as Base } from "@base-ui/react/input";
import { cx } from "./utils";

function Input({ className, ...props }: Base.Props) {
  return <Base className={cx("teddy-control teddy-input", className)} {...props} />;
}

/** Joins an `InputGroupInput` with icons, text or buttons in one frame. */
function InputGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-control teddy-input-group", className)} {...props} />;
}

function InputGroupInput({ className, ...props }: Base.Props) {
  return <Base className={cx("teddy-input-bare", className)} {...props} />;
}

function InputGroupAddon({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cx("teddy-input-addon", className)} {...props} />;
}

function InputGroupButton({ className, ...props }: React.ComponentProps<"button">) {
  return <button type="button" className={cx("teddy-input-action", className)} {...props} />;
}

export {
  Input,
  InputGroup,
  InputGroupInput,
  InputGroupAddon,
  InputGroupButton,
};
