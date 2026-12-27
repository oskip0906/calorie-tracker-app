import * as React from "react";
import { cx } from "./utils";

function Text({ className, ...props }: React.ComponentProps<"p">) {
  return <p className={cx("teddy-text", className)} {...props} />;
}

function Code({ className, ...props }: React.ComponentProps<"code">) {
  return <code className={cx("teddy-code", className)} {...props} />;
}

function Link({ className, ...props }: React.ComponentProps<"a">) {
  return <a className={cx("teddy-link", className)} {...props} />;
}

function Heading({
  className,
  level = 2,
  size = level,
  ...props
}: React.ComponentProps<"h2"> & { level?: 1 | 2 | 3 | 4; size?: 1 | 2 | 3 | 4 }) {
  const Tag = `h${level}` as const;
  return <Tag className={cx("teddy-heading", className)} data-size={size} {...props} />;
}

export {
  Text,
  Code,
  Link,
  Heading,
};
