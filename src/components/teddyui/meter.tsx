"use client";

import * as React from "react";
import { Meter as Base } from "@base-ui/react/meter";
import { cx } from "./utils";

function Meter({
  className,
  label,
  showValue,
  ...props
}: Base.Root.Props & { label?: React.ReactNode; showValue?: boolean }) {
  return (
    <Base.Root className={cx("teddy-progress", className)} {...props}>
      {label && <Base.Label className="teddy-label">{label}</Base.Label>}
      {showValue && <Base.Value className="teddy-slider-value" />}
      <Base.Track className="teddy-track">
        <Base.Indicator className="teddy-track-fill" />
      </Base.Track>
    </Base.Root>
  );
}

export {
  Meter,
};
