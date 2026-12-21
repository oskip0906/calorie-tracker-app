# Calorie Tracker

Keep a private meal history in your browser. Enter foods, portions and estimated kcal yourself, or connect an MCP client that supplies them. The app adds recorded values without estimating food, suggesting amounts or accepting photos. A tilde marks an estimate. Totals use the stored decimals and round once for display. A day without entries stays blank.

## Start locally

Use Node.js 22.12 or later, npm and a running Docker engine with Linux containers. Keep ports 3000 and 54320–54324 free. From the project directory run

```sh
npm ci
npm run setup
npm start
```

Open [Calorie Tracker](http://127.0.0.1:3000). The first setup can take several minutes while Docker downloads images. Setup starts local Supabase, applies pending migrations and writes the local URL and publishable key to `.env.local`. Repeating it preserves the database. Start builds the browser app and stdio adapter, then serves the app on loopback.

Stop the web server with Ctrl+C. Run `npm run stop` to stop local Supabase and keep its data. Run setup and start again to resume.

## Keep access to your history

1. Choose **Start a new history** and confirm your time zone. **Signing out or clearing browser data before linking email can permanently lock you out.**
2. In **Connections**, choose **Link email**. Use a test address such as `reader@example.test` and enter the six-digit code from the [local mailbox](http://127.0.0.1:54324). Local mail stays on this machine.
3. In a different browser profile, choose **Open existing history** and verify the same email with a new code. Both profiles must use the same Supabase project.

Keep the local services and mailbox on a trusted machine. Anyone with access to the mailbox can read local sign-in codes. For an already configured Supabase project, skip local setup and set `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` as shown in `.env.example`. The project needs the migrations, anonymous sign-in, email confirmation and six-digit code templates in this repository. Never supply a privileged key.

## Record a meal

Choose **Today → Add meal**. Enter a name, date, time, foods, portions and a kcal estimate for each item. Review before saving. Expand a meal to edit or delete it. Changing a portion leaves its estimate unchanged. Refresh after another browser or agent saves a meal.

**History** shows seven local dates ending on the selected day. The chart and table open individual days. Totals include all pages. Changing the account time zone regroups the same recorded instants. You must choose an offset for a repeated local time. Skipped local times cannot be saved.

A meal can have 1–50 items. Names and portions allow 1–200 characters and notes allow up to 2,000. The input format accepts 0–100,000 kcal per item with up to three decimals. These are storage limits. Use plain text without links.

## Connect an MCP client

After the build, configure a local stdio server in your client. Set its working directory to this project and run `node dist/mcp/main.js`. Clients that require an absolute path can use the full path to the built script instead. To run through npm use `npm run --silent mcp` so stdout carries only protocol messages.

1. Call `connect` with a `client_name`. Follow the returned link or enter the code in **Connections** within five minutes. Check the entire code. The client supplies its own unverified name.
2. Approve access to read history, create confirmed meals and check receipts for 24 hours. Check `connection_status` for approval and the saved time zone. The grant is stored in a user-only file at `~/.calorie-tracker/agent.json`. Set `CALORIE_TRACKER_AGENT_FILE` to a different file for each independent client. Reconnecting replaces that file. Revoke unneeded grants in **Connections**.
3. Call `preview_meal` with a complete text record. For example

```json
{
  "label": "Lunch",
  "occurred_at": "2026-12-20T12:30:00-05:00",
  "items": [{ "food": "Soup", "portion": "1 bowl", "kcal": 290 }],
  "notes": "Example entry"
}
```

4. Show the complete preview to the person. Corrections require a new preview. Only after explicit confirmation call `save_meal` with the latest `draft_id`. A canceled or replaced draft saves nothing. Drafts live only in the running adapter.
5. If a response is lost, call `operation_status` with the draft ID as `operation_id` before retrying. Retrying the same draft returns the original receipt. A receipt never recreates a deleted meal.
6. Use `get_day` or `get_history` with a local `date` in YYYY-MM-DD format. Pass a returned `next_cursor` as `cursor` for more meals. Restart paging if the result version changes.

Clients supporting form elicitation must get a positive answer in the confirmation form. The adapter waits up to five minutes for that answer. Set the client's tool timeout longer than five minutes to allow time for the save. If confirmation times out or the adapter receives a client cancellation while waiting, it ignores late answers and saves nothing. Call `save_meal` with the same draft ID to confirm again. Once a save starts, cancellation does not stop it. If the outcome is uncertain, check `operation_status` before retrying.

With no elicitation support, the client is responsible for obtaining explicit human confirmation. The database cannot verify that conversation. Keep any photo with your external client. Only text and numbers belong in the tracker. Editing and deleting are browser actions. Revocation waits for work already underway and leaves saved meals in place.

## Tests

- `npm test` type-checks, builds and runs unit and smoke tests without Docker or a database.
- After setup, `npm run test:db` builds and exercises a real local Supabase stack, including ownership, daylight saving, pagination, recalculation, revocation, receipts and the MCP SDK over stdio. It creates synthetic accounts and entries. Run against the local test stack when nobody else is writing, as the concurrency test briefly holds a database lock.

Changes are never queued offline. After an uncertain browser write, refresh and check the history before trying again.
