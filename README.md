# Calorie Tracker

Log meals, set a daily calorie goal and review seven days of history. The journal totals the calorie estimates you or your chat agent provide. Meal photos stay with the chat provider.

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

- Apply migrations in order on a disposable tracker database first. Verify forced row security and no initial shares. The gateway must permit parameterized database queries for this app. Its tracker default rejects them. Review that permission separately because the login also has journal privileges. Keep the app key on the server and never proxy caller-provided SQL.
- For a controlled synthetic test, `FRIENDS_MODE=pilot` requires a server-only `FRIENDS_PILOT_HASHES` list. Use comma-separated lowercase SHA-256 hex digests of UTF-8 `JSON.stringify([OIDC_ISSUER, sub])` for the designated synthetic identities. Missing or malformed lists, fewer than two distinct identities or more than 100 entries disable access. Both participants must be listed. Changing membership invalidates outstanding codes and previews. It hides ineligible links without deleting existing permissions. Use `FRIENDS_MODE=pilot-revoke` with the same roster for a restricted rollback. Revoke before retiring a cohort if those permissions must end permanently.
- Set `FRIENDS_MODE=on` only for an approved rollout. Both people must have access. The server uses the existing browser ID token and app credentials. No server key or extra Google permissions are needed.
- Invitation bursts are limited per verified account across sessions on each server instance. The database enforces five codes and ten attempts per account per day across instances. Proxy addresses and forwarded headers do not identify users. These limits never apply to stopping, removing or blocking.
- With 100 accounts, a person can block at most 99 distinct peers. The list returns up to 100 recent blocks separately from active friends. Add pagination before raising the account cap. Blocking and revocation do not depend on space in the list.
- For rollback, set `FRIENDS_MODE=revoke` to deny shared reads and new permissions while leaving the list, stop, remove, block, cancel and withdraw available. If storage prevents a block, the app attempts removal and reports the missing block separately. If revocation cannot be confirmed, keep reads disabled. Set `FRIENDS_MODE=off` to hide the tab and close the entire API.

### Pausing and resuming daily totals

1. Switch to the appropriate revoke mode first. Confirm that history and new shares are denied and that stopping still works.
2. If journal saves are affected, use a reviewed additive migration to replace `api.friend_maintenance()` with a constant false. During the pause a meal or time zone change clears that owner’s calendar and derived days. A missing calendar keeps the week unavailable even after maintenance resumes.
3. Keep revoke mode active while restoring the function to true. Verify every retained grant and compare all seven dates with the owner’s journal. Rebuild missing or uncertain totals under the owner’s profile lock or revoke the affected grants and require fresh sharing. A new share rebuilds the owner’s whole week for every remaining recipient. After an access incident revoke all uncertain grants before accepting new shares.
4. Verify revoked reads still fail and new saves update totals before reopening sharing. If verification fails, keep reads disabled. Preserve blocks and closed connections. Never restore an older journal to undo a sharing change.
