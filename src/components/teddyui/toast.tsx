"use client";

import * as React from "react";
import { Toast as Base } from "@base-ui/react/toast";
import { Icon, type IconName } from "./icon";

type Variant = "default" | "success" | "warning" | "destructive";

type ToastOptions = {
  title: React.ReactNode;
  description?: React.ReactNode;
  variant?: Variant;
  /** Milliseconds before it closes. 0 keeps it open. */
  timeout?: number;
  action?: { label: React.ReactNode; onClick: () => void };
};

const manager = Base.createToastManager();

const icons: Record<Variant, IconName> = {
  default: "info",
  success: "check",
  warning: "warning",
  destructive: "warning",
};

/** Shows a toast from anywhere. Render one `<Toaster />` near the app root. Returns the toast's id. */
function toast({ variant = "default", action, ...options }: ToastOptions) {
  return manager.add({
    ...options,
    type: variant,
    priority: variant === "destructive" ? "high" : "low",
    actionProps: action && { children: action.label, onClick: action.onClick },
  });
}

toast.dismiss = (id: string) => manager.close(id);

function ToastList() {
  const { toasts } = Base.useToastManager();
  return toasts.map((item) => (
    <Base.Root key={item.id} toast={item} className="teddy-popup teddy-toast" swipeDirection={["right", "down"]}>
      <Base.Content className="teddy-toast-content">
        <Icon name={icons[(item.type as Variant) ?? "default"]} className="teddy-toast-icon" />
        <div className="teddy-toast-body">
          <Base.Title className="teddy-title" />
          <Base.Description className="teddy-description" />
        </div>
        <Base.Action className="teddy-button" data-variant="outline" data-size="sm" />
        <Base.Close className="teddy-toast-close" aria-label="Dismiss">
          <Icon name="x" />
        </Base.Close>
      </Base.Content>
    </Base.Root>
  ));
}

function Toaster(props: Omit<Base.Provider.Props, "toastManager" | "children">) {
  return (
    <Base.Provider toastManager={manager} {...props}>
      <Base.Portal>
        <Base.Viewport className="teddy-toast-viewport">
          <ToastList />
        </Base.Viewport>
      </Base.Portal>
    </Base.Provider>
  );
}

export { toast, Toaster };
