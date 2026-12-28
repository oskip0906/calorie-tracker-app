# Calorie Tracker

Log meals, set a daily calorie goal and browse your history a week at a time. The journal totals the calorie estimates you or your chat agent provide. Meal photos stay with the chat provider.

## Try the local demo

Use Node.js 22.12 or later and npm. No credentials or database are required.

```sh
npm ci
npm start
```

Open [the demo](http://127.0.0.1:3000), choose **Continue with local sign-in**, select Alice or Bob and confirm your time zone. In **Journal**, choose **Add food**, enter a food and its estimated calories, then choose **Save entry**.

**Use synthetic data only.** Anyone on this computer can select either account. Ctrl+C stops the demo and clears its data.

## Connect a chat agent

In **Agents**, choose **Copy link**. Add the link to an MCP client using Streamable HTTP and OAuth. Local clients can use `http://127.0.0.1:3000/mcp`. Cloud agents need a public HTTPS deployment.

Sign in with your journal account and review the requested access. Once connected, try asking:

> Log one bowl of soup at 290 kcal for lunch today at noon. Show me the draft before saving, then tell me how close I am to my daily goal.

Check the time, portion and estimate before confirming. You can revoke access in **Agents**.

## Test

Run `npm test` to check types, build the app and run local tests. For browser tests, run `npm run test:browser` with Chrome installed. Set `CHROME_PATH` if needed.

## Deploy on Vercel

Configure the server variables in [`.env.example`](.env.example), including gateway credentials and a `SESSION_KEY` of 32 random bytes encoded as lowercase hex.

Set `APP_ORIGIN` to the public HTTPS origin without a trailing slash. Register `<APP_ORIGIN>/api/callback` with your OpenID Connect provider. For Google, use `OIDC_CLIENT_AUTH=client_secret_post`.

On a fresh tracker database, apply the SQL files in [migrations](migrations/) once in numeric order for ongoing agent access and daily goals. Build with `npm run build` and serve `public/` using the routes in [vercel.json](vercel.json).

## Optional Friends

Friends is off by default. The browser tab and API require a signed-in session, a completed tracker profile and an explicit server setting. The in-memory demo leaves it off.

Choose a unique username and send a request using the other person’s exact username. Names are case-insensitive, start with a letter and contain 3–24 ASCII letters, numbers or underscores. Renaming cancels pending requests in both directions. Old names stay reserved to the original account. Existing friendships follow the account.

Acceptance immediately gives both people read-only access to all weeks through today, including meals logged before they met. Each week uses the owner’s current time zone and shows counts, calories and ten meals per page with foods, amounts and kcal. Today’s total and current goal are independent of the selected week. Unfriend or block ends both directions. Unblocking never restores a connection. Notes, meal labels, timestamps, account identifiers and sign-in details stay out of responses. Agents have no Friends operations.

### Checking a disposable database

1. Apply migrations in order to a fresh tracker database. Migration 003 replaces an unreleased schema. Do not apply it on top of another 003. Verify forced row security and no initial relationships. Keep the Hub’s owner-only policies on meals and profiles intact.
2. Run `npm run build` and `node scripts/friends-sql.mjs`. Review the four fixed calls and their hashes. The Hub must enforce the exact `sql_allowlist` for the app before enabling `allow_db_sql`. Recheck the list after any SQL or mode change. Keep credentials server-side. No server key or extra sign-in scopes are needed.
3. For `FRIENDS_MODE=pilot`, set the server-only `FRIENDS_PILOT_HASHES` to comma-separated lowercase SHA-256 hex digests of UTF-8 `JSON.stringify([OIDC_ISSUER, sub])` for synthetic accounts. Missing or malformed lists, fewer than two distinct identities or over 100 entries disable access. Both participants must be listed. Roster changes hide ineligible relationships without deleting them. Close them first for permanent revocation. `FRIENDS_MODE=on` admits all eligible users.
4. Verify withdrawal, recipient-only acceptance, old weeks, updates, blocking and removal using separate signed-in accounts. Check both directions and a third account. Confirm agent denial and that old IDs fail after reconnecting. The 100-account limit bounds each list. Add pagination before increasing it. Per-account limits allow ten username attempts and ten request attempts per rolling day, including misses. No directory or separate lookup is available.

Setting a username locks the owner’s profile and copies redacted entries, including the current goal. Remove username ends all friendships and pending requests (including those hidden by pilot changes), purges these copies and stops synchronization. Blocks and reserved names remain. Joining again rebuilds from the current journal. Removal requires the membership version returned by the list. Renaming or rejoining rotates it. Later journal changes maintain one such row per meal or goal in the same transaction. Deletions cascade. No per-friend copies or stored daily sums are needed. History locks the friendship for the read and computes the week from one snapshot. The lower date bound is in [friendSql.ts](src/server/friendSql.ts). History never enters the journal cache. An open view revalidates within 15 seconds and clears on loss of access, hiding the page or going offline.

### Rollback

Use `FRIENDS_MODE=pilot-revoke` with the same roster or `FRIENDS_MODE=revoke` for all users. These modes deny history and new permissions while allowing lists, withdrawal, decline, unfriend, username removal and blocking. Username removal uses delete mode even at the storage cap. At the storage cap the server attempts disconnection if a block cannot be saved and reports the partial result. Keep reads disabled if revocation is uncertain.

Set `FRIENDS_MODE=off` to hide Friends and close the browser API. Disable Hub SQL for the app after revocations. This leaves the journal usable and keeps redacted rows synchronized for people who still have usernames. If synchronization itself needs repair, keep Friends off, use an additive migration, and verify consistency and revocations before restoring reads. Never roll back the journal to restore Friends.
