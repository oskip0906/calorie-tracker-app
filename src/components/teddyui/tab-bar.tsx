"use client";

import * as React from "react";
import { useRender } from "@base-ui/react/use-render";
import { Icon, type IconName } from "./icon";
import { cx } from "./utils";

/** Main navigation at the bottom of a screen. Three to five items. Pass `position="fixed"` to dock standalone to the viewport bottom outside `Screen`. */
function TabBar({
  className,
  position = "default",
  ...props
}: React.ComponentProps<"nav"> & { position?: "default" | "fixed" }) {
  return (
    <nav
      className={cx("teddy-tab-bar", className)}
      aria-label="Main"
      data-position={position === "fixed" ? "fixed" : undefined}
      {...props}
    />
  );
}

/** A link by default. Pass `render` for a router link or a button. Some styles show only the icon. */
function TabBarItem({
  className,
  icon,
  label,
  active,
  render,
  ref,
  ...props
}: Omit<useRender.ComponentProps<"a">, "children"> & { icon: IconName; label: string; active?: boolean }) {
  return useRender({
    render,
    ref,
    defaultTagName: "a",
    props: {
      className: cx("teddy-tab-bar-item", className),
      "aria-current": active ? "page" : undefined,
      ...props,
      children: (
        <>
          <Icon name={icon} />
          <span className="teddy-tab-bar-label">{label}</span>
        </>
      ),
    },
  });
}

export { TabBar, TabBarItem };
