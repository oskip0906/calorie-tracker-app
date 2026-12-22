import { z } from "zod";

// Even Zod's capability probe violates the page's CSP. Disable it before creating schemas.
z.config({ jitless: true });

export const plain = (max = 200, min = 1) =>
  z
    .string()
    .trim()
    .refine((s) => [...s].length >= min && [...s].length <= max, "Check the length.")
    .refine(
      (s) => !/[\0\uD800-\uDFFF]|:\/\/|data:|blob:|www\.|<img[\s/>]/iu.test(s),
      "Use text without links or images.",
    );
export const kcal = z
  .number()
  .min(0)
  .max(100000)
  .refine((n) => Math.round(n * 1000) / 1000 === n, "Use up to three decimals.");
export const instant = z
  .union([z.iso.datetime({ offset: true }), z.iso.datetime({ offset: true, precision: -1 })])
  .refine(
    (s) =>
      /T\d\d:\d\d(:\d\d(\.\d{1,6})?)?(Z|[+-]((0\d|1[0-3]):[0-5]\d|14:00))$/.test(s) &&
      Number.isFinite(Date.parse(s)),
  );
export const mealSchema = z.strictObject({
  label: plain(),
  occurred_at: instant,
  items: z
    .array(z.strictObject({ food: plain(), portion: plain(), kcal }))
    .min(1)
    .max(50),
  notes: plain(2000, 0).optional(),
});
