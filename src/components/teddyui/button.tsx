"use client";

import * as React from "react";
import { Button as Base } from "@base-ui/react/button";
import { cx } from "./utils";

export type ButtonProps = Base.Props & {
  variant?: "default" | "secondary" | "outline" | "ghost" | "destructive" | "link";
  size?: "sm" | "default" | "lg" | "icon" | "icon-sm";
};

/** `type` defaults to "button". Pass `type="submit"` inside forms. For links, use `ButtonLink`. */
function Button({ className, variant = "default", size = "default", ...props }: ButtonProps) {
  return <Base className={cx("teddy-button", className)} data-variant={variant} data-size={size} {...props} />;
}

/** A link that looks like a button. */
function ButtonLink({
  className,
  variant = "default",
  size = "default",
  ...props
}: React.ComponentProps<"a"> & Pick<ButtonProps, "variant" | "size">) {
  return <a className={cx("teddy-button", className)} data-variant={variant} data-size={size} {...props} />;
}

export { Button, ButtonLink };
