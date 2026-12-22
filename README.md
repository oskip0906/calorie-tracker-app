# Calorie Tracker

Keep a private meal history and see estimated kcal for a day or a week. Enter foods, portions and estimates yourself or connect an MCP client. The tracker adds the supplied values. It never estimates a portion from a photo. A tilde marks an estimate. Totals use the stored decimals and round once for display. A day without entries stays blank.

## Try it locally

Use Node.js 22.12 or later and npm.

```sh
npm ci
npm start
```

Open [Calorie Tracker](http://127.0.0.1:3000), choose **Sign in**, and select Alice or Bob. Confirm your time zone. Each test account has a separate history. Sign out in **Connections** to switch accounts.

**Use made-up data only.** The local app starts its own sign-in provider and gateway on loopback. Anyone on the machine can select either account. Data and grants live in memory and disappear when you stop the app with Ctrl+C. Local startup needs no credentials and ignores hosted settings. It leaves existing databases and volumes alone.

## Record a meal

Choose **Today → Add meal**. Enter a name, date, time, foods, portions and a kcal estimate for each item. Review before saving. Expand an entry to edit or delete it. Changing a portion leaves its estimate unchanged. Refresh after another browser or agent saves a meal. Changes are never queued offline. If a save is uncertain, refresh and check history before trying again.

**History** shows seven local dates ending on the selected day. Open a day from the chart or table. Meals appear newest first. Totals include all pages. Changing the time zone regroups the same recorded instants. Choose an offset for a repeated local time. Skipped times cannot be saved.

Use plain text without links or photos. A meal has 1–50 items. Names and portions allow 1–200 characters. Notes allow up to 2,000. Supply 0–100,000 kcal per item with up to three decimal places. These are storage limits.

## Connect an MCP client

Keep the app running. After the build, configure your client to run `node dist/mcp/main.js` in this directory, or pass the absolute path to the script. For npm use `npm run --silent mcp` so stdout carries only protocol messages.

The adapter uses `http://127.0.0.1:3000` by default. Set `CALORIE_TRACKER_URL` to the app’s HTTPS origin for a hosted app. The adapter needs only the app address and its own grant. Each grant is tied to that origin and stored in a user-only file at `~/.calorie-tracker/agent.json`. Set `CALORIE_TRACKER_AGENT_FILE` to a separate path for each independent client. Reconnecting replaces the file. Revoke old grants in **Connections**.

1. Call `connect` with a `client_name`. Follow the link or enter the code in **Connections** within five minutes. Check the entire code. The client supplies its own unverified name.
2. Approve access to read history, create confirmed meals and check receipts for 24 hours. Use `connection_status` to check approval and the account time zone.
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
5. If a response is lost, call `operation_status` with the draft ID as `operation_id` before retrying. An identical retry returns the original receipt, even after deletion.
6. Use `get_day` or `get_history` with a local `date` in YYYY-MM-DD format. Pass `next_cursor` as `cursor` for more meals. Restart paging if the version changes.

With form elicitation the person must accept the confirmation form. Set the client timeout longer than five minutes. A timeout or client cancellation while waiting saves nothing. Try the same draft again to confirm. Once a save starts, cancellation cannot stop it. Without elicitation the client is responsible for getting explicit human confirmation.

Keep photos with the external client. Editing and deletion are browser actions. Revoking access leaves saved meals in place. Work already in progress may finish.

## Hosted configuration

The Express entry is `src/index.ts`. The build command is `npm run build`. Vite writes only browser assets to `public/`. Vercel serves these files and runs the app API. The local demo is separate.

Use the server environment variables in [the example](.env.example). Never put them in the browser build or the MCP client.

- Set `APP_ORIGIN` to the public HTTPS origin without a trailing slash. Register `<APP_ORIGIN>/api/callback` at your OpenID Connect provider.
- Set `OIDC_ISSUER` to the exact HTTPS issuer, including any tenant path. Set `OIDC_CLIENT_ID` and `OIDC_CLIENT_SECRET`. The default `OIDC_CLIENT_AUTH` is `client_secret_basic`. Choose `client_secret_post` if required or `none` for a public client without a secret. The provider needs discovery, signed ID tokens, the authorization code flow and S256 PKCE. Use the same issuer and audience at the gateway.
- Set `SESSION_KEY` to 32 random bytes encoded as 64 lowercase hexadecimal characters. Keep the same key on all instances. Rotation signs everyone out. The encrypted HTTP-only session expires with the ID token or after an hour, whichever comes first. Keep ID token claims small. Sign-in fails if the encrypted cookie value exceeds 3,900 characters. Sign-out clears the app session in this browser. It does not sign you out of your identity provider or revoke MCP grants.
- Set `GATEWAY_ORIGIN` to the gateway HTTPS origin without a path or trailing slash. Supply `CF_ACCESS_CLIENT_ID`, `CF_ACCESS_CLIENT_SECRET` and `APP_KEY` on the server. The gateway must support the fixed calorie-tracker v1 operations and independently check the provider ID token or agent grant. It owns persistence, account isolation and atomic writes.

## Run checks

`npm test` checks types, builds the application and runs the release suite. It uses synthetic accounts, a local signing key, a loopback gateway and the MCP SDK over stdio. It does not connect to a hosted provider or database. Database locking, deployed routing and live provider settings need separate verification.
