import * as React from "react";
import { Icon, type IconName } from "./icon";
import { cx } from "./utils";

function AlertTitle({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-title", className)} {...props} />;
}

function AlertDescription({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-description", className)} {...props} />;
}

function AlertAction({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-alert-action", className)} {...props} />;
}

type Variant = "default" | "success" | "warning" | "destructive";

const icons: Record<Variant, IconName> = {
  default: "info",
  success: "check",
  warning: "warning",
  destructive: "warning",
};

function Alert({ className, variant = "default", children, ...props }: React.ComponentProps<"div"> & { variant?: Variant }) {
  return (
    <div role={variant === "destructive" ? "alert" : "status"} className={cx("teddy-alert", className)} data-variant={variant} {...props}>
      <Icon name={icons[variant]} />
      <div className="teddy-alert-body">{children}</div>
    </div>
  );
}

export {
  AlertTitle,
  AlertDescription,
  AlertAction,
  Alert,
};
