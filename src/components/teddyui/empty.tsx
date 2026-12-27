import * as React from "react";
import { cx } from "./utils";

function Empty({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-empty", className)} {...props} />;
}

function EmptyMedia({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-empty-media", className)} {...props} />;
}

/** Set `level` to fit the page's heading order. The size does not change. */
function EmptyTitle({ className, level = 3, ...props }: React.ComponentProps<"h3"> & { level?: 1 | 2 | 3 | 4 | 5 | 6 }) {
  const Tag = `h${level}` as const;
  return <Tag className={cx("teddy-title", className)} {...props} />;
}

function EmptyDescription({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cx("teddy-description", className)} {...props} />;
}

function EmptyActions({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-empty-actions", className)} {...props} />;
}

export {
  Empty,
  EmptyMedia,
  EmptyTitle,
  EmptyDescription,
  EmptyActions,
};
