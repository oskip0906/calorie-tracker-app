import { z } from "zod";
import { mealSchema } from "./validation.js";

const handle = z.string().regex(/^[a-z][a-z0-9_]{2,23}$/);
export const friendName = z
  .string()
  .trim()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{2,23}$/)
  .toLowerCase();
const id = z.uuid();
const peer = z.strictObject({ id, name: handle });
const peers = z.array(peer).max(100);
const list = z
  .strictObject({
    username: handle.nullable(),
    membership: id.nullable(),
    incoming: peers,
    outgoing: peers,
    friends: peers,
    blocks: peers,
  })
  .refine((data) => !!data.username === !!data.membership);
const date = z.iso.date();
const energy = z.number().nonnegative();
const day = z.strictObject({ date, kcal: energy.nullable(), count: z.int().nonnegative() });
export const pageSize = 10;
const history = z
  .strictObject({
    name: handle,
    today: date,
    goal: z.int().positive().nullable(),
    logged: energy.nullable(),
    days: z
      .array(day)
      .length(7)
      .refine((rows) =>
        rows.every(
          (row, i) =>
            Date.parse(row.date) === Date.parse(rows[0]!.date) + i * 86400000 &&
            (row.count === 0) === (row.kcal === null),
        ),
      ),
    meals: z.array(z.strictObject({ date, kcal: energy, items: mealSchema.shape.items })).max(pageSize),
  })
  .refine(
    (h) =>
      h.days.length === 7 &&
      h.days[6]!.date <= h.today &&
      h.meals.every((m) => h.days.some((d) => d.date === m.date)),
  );
const write = z.strictObject({ operation_id: id });
const target = write.extend({ id });
const ok = z.strictObject({ ok: z.literal(true) });

export const friends = {
  friends_list: { input: z.strictObject({}), output: list },
  friend_username: { input: write.extend({ name: friendName, previous: handle.nullable() }), output: ok },
  friend_leave: { input: write.extend({ membership: id }), output: ok },
  friend_request: { input: write.extend({ name: friendName, from: handle }), output: ok },
  friend_accept: { input: target, output: ok },
  friend_decline: { input: target, output: ok },
  friend_withdraw: { input: target, output: ok },
  friend_remove: { input: target, output: ok },
  friend_block: { input: target, output: ok },
  friend_unblock: { input: target, output: ok },
  friend_history: {
    input: z.strictObject({
      id,
      ending: date.refine((v) => v >= "0001-01-07").nullable(),
      page: z.int().min(0).max(1999),
    }),
    output: history,
  },
};

export type FriendList = z.output<typeof list>;
export type Friend = z.output<typeof peer>;
export type FriendHistory = z.output<typeof history>;
export type FriendOperation = keyof typeof friends;

export function progress({ logged, goal }: Pick<FriendHistory, "logged" | "goal">) {
  if (logged === null) return "No logs today";
  if (goal === null) return "No goal";
  return logged > goal ? "Over goal" : logged === goal ? "Goal reached" : "On track";
}
