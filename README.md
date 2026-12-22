# Calorie Tracker

Keep a private meal journal with daily and seven-day estimates. Enter foods, portions and estimated kcal yourself or connect an agent. The tracker adds the values you supply. Photos stay with your agent.

## Try it locally

Use Node.js 22.12 or later and npm.

```sh
npm ci
npm start
```

Open [Calorie Tracker](http://127.0.0.1:3000), choose **Continue with local sign-in**, then select Alice or Bob. Confirm your time zone. Each account starts with its own empty journal. To switch accounts, open **Settings** and choose **Sign out**.

**Use made-up data only.** Anyone on this computer can choose either demo account. The demo runs a local sign-in provider and gateway on loopback. It needs no credentials or database. Ctrl+C stops the demo and clears its in-memory accounts, meals and grants. The MCP adapter’s token file stays on disk. That token no longer works after the demo stops.

If port 3000 is in use (`EADDRINUSE`), choose another port. In PowerShell, run the following commands.

```powershell
$env:PORT = "3123"
npm start
```

On macOS or Linux, run `PORT=3123 npm start`. Open [the app on port 3123](http://127.0.0.1:3123) and set `CALORIE_TRACKER_URL=http://127.0.0.1:3123` in your MCP client’s environment. Use the same address in both places.

## When the app is full

Signing in doesn’t reserve a place. The app creates your journal when you confirm your time zone. If the account limit has been reached, you’ll see **Calorie Tracker is full** and setup stops. Choose **Sign out**. If you already have a journal, sign in with the account you used to create it. Existing users can still open their journals and change time zones.

## Record a meal

1. In **Journal**, use the arrows or select a date. Choose **Add meal**.
2. Enter a meal name, local date and time. Add each food with its portion and estimated kcal. Changing a portion keeps its estimate unchanged.
3. Choose **Review meal**. Check every item, the notes and the time. Use **Back to edit** to make corrections or **Save meal** to record it. Canceling a draft saves nothing.
4. Expand a meal to **Edit** or **Delete** it. Review your changes before saving. A date change updates both days. Deletion requires confirmation and can’t be undone.

A meal has 1–50 foods. Meal names, foods and portions allow 1–200 characters each after trimming. Notes allow up to 2,000. Each food needs 0–100,000 kcal with at most three decimal places. Use plain text. The app rejects `<img>` tags and common link patterns such as `://`, `www.`, `data:` and `blob:`. A bare domain can still pass as text.

If a save or edit is refused (HTTP 429), the app may be busy or a meal, edit or storage limit may apply. The response doesn’t say which limit applies. Keep the editor open to retain your draft. You can review it, choose **Back to edit** or try saving again later. The app won’t retry automatically.

## Read your journal

**Journal** shows the newest meal first. The ≈ symbol marks an estimate. Each total uses the stored decimals and rounds once for display, so rounded items may not add up to the displayed total. **History** shows seven local dates ending on your selected day. Use the arrows to move one week or open a date in the table. **No entries** means nothing was recorded. A recorded zero appears as 0. Totals include meals beyond **Load more**.

Use **Refresh** after another device or agent saves a meal. You can also open the date picker and choose **Apply** with the same date selected. Offline changes are never queued. If a save is unconfirmed, check the journal or the current meal before trying again. If the app confirms a save but the refresh fails, retry the refresh. If someone else changed the meal, compare both versions and review the current entry before editing or deleting it.

**Settings** controls the time zone for all devices. Switching zones regroups the same saved instants. During a clock change, choose an offset for a repeated time or another time for a skipped hour. For appearance, choose **System**, **Light** or **Dark**. The header button switches between light and dark. This preference stays in your browser.

## Connect an MCP client

Keep the app running. After the build, configure the client to run `node dist/mcp/main.js` in this directory, or pass the absolute path to the script. For npm use `npm run --silent mcp` so stdout carries only protocol messages.

If your client mentions **Connections**, open **Agents**. To refresh **Today**, open **Journal**, select today’s date and choose **Apply**. This reloads the meals even if you were already looking at today.

The adapter defaults to `http://127.0.0.1:3000`. For a hosted app set `CALORIE_TRACKER_URL` to its HTTPS origin. The adapter stores its token and app address in a user-only file at `~/.calorie-tracker/agent.json`. Keep it private. Set `CALORIE_TRACKER_AGENT_FILE` to a separate path for each independent client. Reconnecting replaces the file. Revoking a grant or stopping the demo leaves the file on disk.

1. Call `connect` with a `client_name`. Open the pairing link or paste the 12-character code in **Agents** and choose **Review request** within five minutes. Check the entire code. The agent supplies its own unverified name. Closing the review leaves the request pending. **Cancel request** consumes the code.
2. Choose **Allow for 24 hours** to let the agent read history, create meals you confirm in the agent and check save status. Use `connection_status` to check approval and the account time zone. The agent can’t change your profile, edit meals or delete them.
3. Call `preview_meal` with the complete record. Include an explicit UTC offset as in this example.

```json
{
  "label": "Lunch",
  "occurred_at": "2026-12-20T12:30:00-05:00",
  "items": [{ "food": "Soup", "portion": "1 bowl", "kcal": 290 }],
  "notes": "Example entry"
}
```

4. Show the person the full preview. Corrections require a fresh preview. Only after explicit confirmation call `save_meal` with the latest `draft_id`. Drafts live only in the running adapter.
5. If a response is lost or a save returns HTTP 429, call `operation_status` with the draft ID as `operation_id` before retrying. A 429 is an error. Only a successful `saved` receipt with the matching operation ID confirms a save. An identical retry returns the original receipt, even after deletion.
6. Use `get_day` or `get_history` with a local `date` in YYYY-MM-DD format. Pass `next_cursor` as `cursor` for more meals. Restart paging if the version changes.

With form elicitation the person must accept the confirmation form. Declining or closing the form discards the draft. Set the client timeout longer than five minutes. If the request times out or the client cancels while waiting for confirmation, nothing is saved and you can try the same draft again. Once a save starts, cancellation cannot stop it. Without elicitation the client is responsible for getting explicit human confirmation.

In **Agents**, use **Revoke access** to disconnect one agent. Wait for confirmation. Work in progress may finish, and other grants and saved meals stay in place. If the result is uncertain, choose **Check agent access**. Signing out leaves existing grants active.

## Hosted configuration

Run `npm run build` to compile the server and build the journal. Vercel serves Vite's `public/` directory directly. Only `/api/(.*)` is rewritten to `/api/index`. The single function in `api/index.js` exports the compiled Express app directly so it receives the original path and query and parses JSON with the app's size limit. The function builder runs `npm run vercel-build` to generate `dist/index.js` and its imports before dependency tracing, even when built separately from the journal.

Without server settings, known API routes return HTTP 500 with `{"error":"unavailable"}`. Unknown API paths return HTTP 404 with `{"error":"not_found"}`. The local demo is separate. To label the sign-in button, optionally set `VITE_PROVIDER_NAME` before building. This is a public display name. It does not configure authentication.

Use the server environment variables in [the example](.env.example). Never put them in the browser build or the MCP client.

- Set `APP_ORIGIN` to the public HTTPS origin without a trailing slash. Register `<APP_ORIGIN>/api/callback` at your OpenID Connect provider.
- For Google, create a web application client, set `OIDC_ISSUER=https://accounts.google.com`, and supply `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. Use `VITE_PROVIDER_NAME=Google` at build time for the button. At interactive sign-in the app requests the `openid` scope with [offline access and consent](https://developers.google.com/identity/protocols/oauth2/web-server#offline) so returning users can also receive a refresh token.
- For another provider, use its exact HTTPS issuer, including any tenant path. The default `OIDC_CLIENT_AUTH` is `client_secret_basic`. Choose `client_secret_post` if required or `none` for a public client without a secret. The provider needs discovery, signed ID tokens, the authorization code flow and S256 PKCE. The app requests `offline_access` when advertised. Silent renewal requires a refresh token and a signed ID token on refresh. Use the same issuer and audience at the gateway.
- Set `SESSION_KEY` to 32 random bytes encoded as 64 lowercase hexadecimal characters. Keep the same key on all instances. Rotation signs everyone out. Keep token claims small. The encrypted cookie value must fit in 3,900 characters.
- Set `GATEWAY_ORIGIN` to the gateway HTTPS origin without a path or trailing slash. Supply `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` and `APP_KEY` on the server. The gateway must support the fixed calorie-tracker v1 operations and independently check the provider ID token or agent grant. It owns persistence, account isolation and atomic writes.

### Session renewal

The server stores the ID and refresh tokens in an encrypted cookie specific to each login. A separate encrypted cookie identifies the active login. Both are HttpOnly and SameSite=Strict, and hosted cookies also require HTTPS. Only sign-in sets the active login, so a late renewal cannot undo sign-out or replace a newer account.

The server renews a token close to expiry or when you return after expiry. It checks the new signature, issuer, audience and original account before sending the ID token to the gateway. It keeps the previous refresh token if the provider omits a replacement. An open draft stays on screen during successful renewal. The app never replays a meal write to recover a session.

A login lasts up to 30 days from sign-in. Without a refresh token the session ends with the ID token or after an hour, whichever comes first. If renewal fails or the account changes, the app closes the private view and asks you to sign in again. **Sign out** clears this browser’s app session. Your provider session and MCP grants stay active.

## Run checks

`npm test` checks types, builds the application and tests journal rendering, meal drafts, history, access and the API. It uses synthetic accounts, a local signing key, a loopback gateway and the MCP SDK over stdio. It does not connect to a hosted provider or database. Database locking, deployed routing and live provider settings need separate verification.

With Chrome installed, run `npm run test:browser` to check double taps, held keys, keyboard focus, same-day refresh, session renewal, conflicting edits and deletes, agent permissions and theme startup. If `google-chrome` is unavailable on your path, set `CHROME_PATH` to the browser executable. The checks use a temporary profile and the local demo.

To check capacity handling against the local stub, run the following after `npm ci`. The Chrome tests simulate full accounts and storage, refuse selected requests and count gateway calls to check for retries.

```sh
npm run build
node --test tests/gateway/contract.test.mjs tests/smoke/gateway.test.mjs tests/smoke/outcome.test.mjs
node --test --test-name-pattern="full profile|limited" tests/browser/dialogs.test.mjs
```

### Optional disposable gateway check

If you have the companion gateway, start a **fresh synthetic stack** with its `gateway/local-dev.ps1` on the default loopback ports. In a separate shell set `DEV_CONFIG_FILE` and `NODE_EXTRA_CA_CERTS` to the two file paths printed by that command. Keep these files private. Set `CHROME_PATH` if needed and run `npm run test:gateway`.

This uses the disposable issuer, gateway and Postgres with two new accounts. It runs browser sign-in, time zone setup, meal changes and paging, checks account isolation, and exercises pairing, confirmed save, retry and revocation through the stdio adapter. It also shortens token lifetimes and simulates refused renewal. The temporary Chrome profile accepts the test issuer’s certificate by public key. No system trust settings change.

To explore the built app against that stack, run `node scripts/disposable.mjs` and open the loopback address it prints. Use synthetic data only. Stop the app and stack with Ctrl+C. Restart the stack before repeating the automated check so the test accounts start empty.
