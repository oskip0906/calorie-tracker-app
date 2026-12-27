"use client";

import * as React from "react";
import { AlertDialog as Base } from "@base-ui/react/alert-dialog";
import { cx } from "./utils";

const AlertDialog = Base.Root;
const AlertDialogTrigger = Base.Trigger;
const AlertDialogClose = Base.Close;

function AlertDialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-dialog-header", className)} {...props} />;
}

function AlertDialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return <div className={cx("teddy-dialog-footer", className)} {...props} />;
}

function AlertDialogTitle({ className, ...props }: Base.Title.Props) {
  return <Base.Title className={cx("teddy-title", className)} {...props} />;
}

function AlertDialogDescription({ className, ...props }: Base.Description.Props) {
  return <Base.Description className={cx("teddy-description", className)} {...props} />;
}

function AlertDialogContent({ className, ...props }: Base.Popup.Props) {
  return (
    <Base.Portal>
      <Base.Backdrop className="teddy-backdrop" />
      <Base.Viewport className="teddy-dialog-viewport">
        <Base.Popup className={cx("teddy-popup teddy-dialog", className)} {...props} />
      </Base.Viewport>
    </Base.Portal>
  );
}

export {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogClose,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogContent,
};
