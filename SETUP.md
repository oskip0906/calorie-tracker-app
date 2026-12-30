# Calorie Tracker setup

## Try the local demo

Use Node.js 22.12 or later and npm. Run commands from the repository root. The demo requires no credentials or database and leaves Friends off.

```sh
npm ci
npm start
```

Open [the demo](http://127.0.0.1:3000), choose **Continue with local sign-in**, select Alice or Bob and confirm your time zone. In **Journal**, choose **Add food**, enter a food and its estimated calories, then choose **Save entry**.

**Use synthetic data only.** Anyone on this computer can select either account. Ctrl+C stops the demo and clears its data.

## Connect a chat agent

In **Agents**, choose **Copy link**. Add the link to an MCP client using Streamable HTTP and OAuth. Local clients can use `http://127.0.0.1:3000/mcp`. Cloud agents need a public HTTPS deployment.

Sign in with your journal account and review the requested access. Once connected, try this request.

> Log one bowl of soup at 290 kcal for lunch today at noon. Show me the draft before saving, then tell me how close I am to my daily goal.

Check the time, portion and estimate before confirming. To disconnect, open **Agents**, choose **Revoke** beside the agent and confirm with **Revoke access**.

## Test

Run `npm test` to check types, build the app and run local tests. For browser tests, run `npm run test:browser` with Chrome installed. Set `CHROME_PATH` if needed.

## Deploy on Vercel

Configure the server variables in [`.env.example`](.env.example), including gateway credentials and a `SESSION_KEY` of 32 random bytes encoded as lowercase hex.

### Configure sign-in

Set `APP_ORIGIN` to the public HTTPS origin without a trailing slash. Register `<APP_ORIGIN>/api/callback` with your OpenID Connect provider. For Google, use `OIDC_CLIENT_AUTH=client_secret_post`.

### Migrate and deploy

On a fresh tracker database, apply the SQL files in [migrations](migrations/) once in numeric order for ongoing agent access and daily goals. Check the [Friends migration precautions](FRIENDS.md#checking-a-disposable-database) before applying migration 003.

Build with `npm run build` and serve `public/` using the routes in [vercel.json](vercel.json).

See [Friends](FRIENDS.md) for pilot access, verification and rollback.
