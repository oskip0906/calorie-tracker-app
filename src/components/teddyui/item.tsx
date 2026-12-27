"use client";

import * as React from "react";
import { useRender } from "@base-ui/react/use-render";
import { cx } from "./utils";

/** Rows such as holdings, accounts and transactions. */
function ItemGroup({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-row-group", className)} {...props} />;
}

/** Small heading over a run of rows, such as a date. */
function ItemGroupLabel({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-row-group-label", className)} {...props} />;
}

/** One row. To make it clickable, pass `render={<button type="button" />}` or `render={<a href="…" />}`. */
function Item({ className, render, ref, ...props }: useRender.ComponentProps<"div">) {
  return useRender({
    render,
    ref,
    defaultTagName: "div",
    props: { className: cx("teddy-row", className), ...props },
  });
}

/** Leading picture or icon. "icon" puts an `Icon` on a tile. */
function ItemMedia({
  className,
  variant = "default",
  ...props
}: React.ComponentProps<"span"> & { variant?: "default" | "icon" }) {
  return <span className={cx("teddy-row-media", className)} data-variant={variant} {...props} />;
}

function ItemContent({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cx("teddy-row-content", className)} {...props} />;
}

function ItemTitle({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cx("teddy-row-title", className)} {...props} />;
}

function ItemDescription({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cx("teddy-row-description", className)} {...props} />;
}

/** Trailing amounts, badges or controls. Stacks its children and aligns them to the end. */
function ItemEnd({ className, ...props }: React.ComponentProps<"span">) {
  return <span className={cx("teddy-row-end", className)} {...props} />;
}

export { ItemGroup, ItemGroupLabel, Item, ItemMedia, ItemContent, ItemTitle, ItemDescription, ItemEnd };
