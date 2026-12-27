"use client";

import * as React from "react";
import { Field as Base } from "@base-ui/react/field";
import { cx } from "./utils";

function Textarea({ className, ...props }: Omit<React.ComponentProps<"textarea">, "className"> & { className?: string }) {
  return (
    <Base.Control
      render={<textarea {...props} />}
      className={cx("teddy-control teddy-textarea", className)}
    />
  );
}

export {
  Textarea,
};
