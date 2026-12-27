"use client";

import * as React from "react";
import { Dialog as Base } from "@base-ui/react/dialog";
import { Icon } from "./icon";
import { cx } from "./utils";

const Dialog = Base.Root;
const DialogTrigger = Base.Trigger;
const DialogClose = Base.Close;

function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-dialog-header", className)} {...props} />;
}

function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-dialog-footer", className)} {...props} />;
}

function DialogTitle({ className, ...props }: Base.Title.Props) {
  return <Base.Title className={cx("teddy-title", className)} {...props} />;
}

function DialogDescription({ className, ...props }: Base.Description.Props) {
  return <Base.Description className={cx("teddy-description", className)} {...props} />;
}

function DialogContent({
  className,
  children,
  showClose = true,
  ...props
}: Base.Popup.Props & { showClose?: boolean }) {
  return (
    <Base.Portal>
      <Base.Backdrop className="teddy-backdrop" />
      <Base.Viewport className="teddy-dialog-viewport">
        <Base.Popup className={cx("teddy-popup teddy-dialog", className)} {...props}>
          {children}
          {showClose && (
            <Base.Close className="teddy-close" aria-label="Close">
              <Icon name="x" />
            </Base.Close>
          )}
        </Base.Popup>
      </Base.Viewport>
    </Base.Portal>
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogClose,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogContent,
};
