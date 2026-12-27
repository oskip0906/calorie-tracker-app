import { z } from "zod";
import { instant } from "./validation.js";

export const friendName = z
  .string()
  .refine(
    (s) =>
      s.length <= 128 &&
      !/[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]|:\/\/|www\.|(?:mailto|data|tel|javascript):|[\p{L}\d-]+\.[\p{L}\d-]+/iu.test(
        s,
      ),
  )
  .transform((s) => s.trim())
  .refine((s) => [...s].length <= 32 && /[^\s\p{M}]/u.test(s));

const id = z.uuid();
const code = z.string().regex(/^[A-Za-z0-9_-]{32}$/);
const phrase = z.string().regex(/^[a-z]+ [a-z]+ [0-9]{4}$/);
const peer = z.strictObject({ id, name: friendName, phrase });
const link = peer.extend({ version: id, outgoing: z.boolean(), incoming: z.boolean() });
const invite = z.strictObject({ id, expires_at: instant });
const list = z.strictObject({
  invite: invite.nullable(),
  requests: z.array(peer).max(1),
  friends: z.array(link).max(20),
  blocks: z.array(peer).max(100),
});
const days = z
  .array(z.strictObject({ date: z.iso.date(), kcal: z.int().nonnegative().nullable() }))
  .length(7)
  .refine((rows) =>
    rows.every((row, i) => Date.parse(row.date) === Date.parse(rows[0]!.date) + i * 86400000),
  );
const preview = z.strictObject({ days, proof: z.string().regex(/^[a-f0-9]{64}$/) });
const receipt = z.strictObject({ id, phrase });
const write = z.strictObject({ operation_id: id });
const target = write.extend({ id });
const change = target.extend({ version: id });
const ok = z.strictObject({ ok: z.literal(true) });
const read = z.strictObject({ id });

export const friends = {
  friends_list: { input: z.strictObject({}), output: list },
  friend_invite_create: {
    input: write.extend({ name: friendName, replace: id.nullable() }),
    output: invite.extend({ code }),
  },
  friend_invite_cancel: { input: target, output: ok },
  friend_request: { input: write.extend({ name: friendName, code }), output: receipt },
  friend_withdraw: { input: target, output: ok },
  friend_decide: { input: target.extend({ decision: z.enum(["accept", "decline", "block"]) }), output: ok },
  friend_share: {
    input: z.discriminatedUnion("on", [
      change.extend({ on: z.literal(true), proof: preview.shape.proof }),
      change.extend({ on: z.literal(false) }),
    ]),
    output: ok,
  },
  friend_preview: { input: read, output: preview },
  friend_history: { input: read, output: z.strictObject({ days }) },
  friend_remove: { input: change, output: ok },
  friend_block: { input: change, output: ok },
  friend_unblock: { input: target, output: ok },
};

export type FriendList = z.output<typeof list>;
export type Friend = z.output<typeof link>;
export type FriendPreview = z.output<typeof preview>;
export type FriendReceipt = z.output<typeof receipt>;
export type FriendOperation = keyof typeof friends;
export type FriendInput<K extends FriendOperation> = z.input<(typeof friends)[K]["input"]>;
