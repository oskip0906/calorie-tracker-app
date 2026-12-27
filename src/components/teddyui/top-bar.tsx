"use client";

import * as React from "react";
import { useRender } from "@base-ui/react/use-render";
import { cx } from "./utils";

/** Top navigation bar with brand, primary links, and trailing actions. */
function TopBar({
  className,
  sticky = false,
  children,
  ...props
}: React.ComponentProps<"header"> & {
  /** Pins the bar to the top of the viewport while scrolling. */
  sticky?: boolean;
}) {
  return (
    <header className={cx("teddy-top-bar", className)} data-sticky={sticky ? "" : undefined} {...props}>
      <div className="teddy-top-bar-inner">{children}</div>
    </header>
  );
}

/** Brand or title at the start of `TopBar`. A link by default; pass `render` for a router link or plain element. */
function TopBarBrand({ className, render, ref, ...props }: useRender.ComponentProps<"a">) {
  return useRender({
    render,
    ref,
    defaultTagName: "a",
    props: {
      className: cx("teddy-top-bar-brand", className),
      ...props,
    },
  });
}

/** Primary navigation links inside `TopBar`. */
function TopBarNav({ className, "aria-label": ariaLabel = "Main", ...props }: React.ComponentProps<"nav">) {
  return <nav aria-label={ariaLabel} className={cx("teddy-top-bar-nav", className)} {...props} />;
}

/** A link in `TopBarNav`. Pass `active` (or `aria-current="page"`) for the current page, and `render` for a router link or button. */
function TopBarLink({
  className,
  active,
  render,
  ref,
  ...props
}: useRender.ComponentProps<"a"> & { active?: boolean }) {
  return useRender({
    render,
    ref,
    defaultTagName: "a",
    props: {
      className: cx("teddy-top-bar-link", className),
      "aria-current": active ? "page" : undefined,
      ...props,
    },
  });
}

/** Trailing actions at the end of `TopBar`, such as a theme toggle or account menu. */
function TopBarActions({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-top-bar-actions", className)} {...props} />;
}

export { TopBar, TopBarBrand, TopBarNav, TopBarLink, TopBarActions };
