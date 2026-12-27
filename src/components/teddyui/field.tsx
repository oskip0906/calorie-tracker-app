"use client";

import { Field as Base } from "@base-ui/react/field";
import { Fieldset as BaseFieldset } from "@base-ui/react/fieldset";
import { Form as BaseForm } from "@base-ui/react/form";
import { cx } from "./utils";

function Field({ className, ...props }: Base.Root.Props) {
  return <Base.Root className={cx("teddy-field", className)} {...props} />;
}

function FieldLabel({ className, ...props }: Base.Label.Props) {
  return <Base.Label className={cx("teddy-label", className)} {...props} />;
}

function FieldDescription({ className, ...props }: Base.Description.Props) {
  return <Base.Description className={cx("teddy-description", className)} {...props} />;
}

function FieldError({ className, ...props }: Base.Error.Props) {
  return <Base.Error className={cx("teddy-field-error", className)} {...props} />;
}

/** Lays out a checkbox, radio or switch beside its label. Goes inside a `Field`, `CheckboxGroup` or `RadioGroup`. */
function FieldItem({ className, ...props }: Base.Item.Props) {
  return <Base.Item className={cx("teddy-field-item", className)} {...props} />;
}

function FieldSet({ className, ...props }: BaseFieldset.Root.Props) {
  return <BaseFieldset.Root className={cx("teddy-fieldset", className)} {...props} />;
}

function FieldLegend({ className, ...props }: BaseFieldset.Legend.Props) {
  return <BaseFieldset.Legend className={cx("teddy-legend", className)} {...props} />;
}

const Form = (({ className, ...props }: BaseForm.Props) => (
  <BaseForm className={cx("teddy-form", className)} {...props} />
)) as typeof BaseForm;

export {
  Field,
  FieldLabel,
  FieldDescription,
  FieldError,
  FieldItem,
  FieldSet,
  FieldLegend,
  Form,
};
