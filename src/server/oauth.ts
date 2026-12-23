import { createHash, hkdfSync, randomBytes, timingSafeEqual } from "node:crypto";
import type { Request, Response } from "express";
import { EncryptJWT, jwtDecrypt } from "jose";
import { z } from "zod";
import { agent, browser, gatewayBrowser } from "../shared/operations.js";
import { plain } from "../shared/validation.js";
import type { Settings } from "./config.js";
import type { createGatewayClient } from "./gateway.js";
import { approvalName, displayName, expiry, reserved, rotationName } from "./ongoing.js";

type Gateway = ReturnType<typeof createGatewayClient>;
const now = () => Math.floor(Date.now() / 1000);
const random = () => randomBytes(32).toString("hex");
const digest = (s: string) => createHash("sha256").update(s).digest("base64url");
const scope = "journal";
const scopes = z.enum([scope, "journal offline_access", "offline_access journal"]);
const methods = ["none", "client_secret_basic", "client_secret_post"] as const;
const grants = ["authorization_code", "refresh_token"] as const;
const accessLifetime = 15 * 60;
const publicMetadata = "/.well-known/oauth-protected-resource/mcp";
const opaque = z.string().min(1).max(8192);

function validRedirect(uri: string) {
  if (!/^https?:\/\/[^/]/.test(uri) || /[^\x21-\x7e]|[#\\]/.test(uri) || !URL.canParse(uri)) return false;
  const url = new URL(uri);
  const loopback = /^http:\/\/(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?(?:[/?]|$)/i.test(uri);
  return (
    (loopback || url.protocol === "https:") &&
    !url.username &&
    !url.password &&
    !["code", "state", "error", "iss"].some((key) => url.searchParams.has(key))
  );
}

const metadata = z.object({
  redirect_uris: z.array(z.string().max(1024).refine(validRedirect)).min(1).max(10),
  client_name: plain(120)
    .refine((s) => !reserved(s) && !/[\p{Cc}\p{Cf}]/u.test(s))
    .default("MCP client"),
  token_endpoint_auth_method: z.enum(methods).default("none"),
  grant_types: z
    .array(z.enum(grants))
    .max(2)
    .refine((g) => g.includes("authorization_code") && new Set(g).size === g.length)
    .default([...grants]),
  response_types: z.tuple([z.literal("code")]).default(["code"]),
  scope: scopes.default(scope),
});
const authorization = z.object({
  client_id: opaque,
  redirect_uri: z.string(),
  response_type: z.literal("code"),
  response_mode: z.literal("query").optional(),
  state: z
    .string()
    .max(1024)
    .regex(/^[\x20-\x7e]*$/)
    .optional(),
  code_challenge: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  code_challenge_method: z.literal("S256"),
  scope: scopes.optional(),
  resource: z.string().optional(),
});
const tokenFields = {
  client_id: opaque.optional(),
  client_secret: opaque.optional(),
  resource: z.string().optional(),
  scope: scopes.optional(),
};
const tokenRequest = z.discriminatedUnion("grant_type", [
  z.object({
    ...tokenFields,
    grant_type: z.literal("authorization_code"),
    refresh_token: z.never().optional(),
    code: opaque,
    code_verifier: z.string().regex(/^[A-Za-z0-9._~-]{43,128}$/),
    redirect_uri: z.string(),
  }),
  z.object({
    ...tokenFields,
    grant_type: z.literal("refresh_token"),
    refresh_token: opaque,
    code: z.never().optional(),
    code_verifier: z.never().optional(),
    redirect_uri: z.never().optional(),
  }),
]);

type Registration = z.output<typeof metadata> & { secretHash?: string };
type Binding = { agentToken: string; client: string; offline?: boolean };
type Grant = Binding & { until: number | null };
type Proof = { redirect_uri: string; challenge: string };
type Payloads = {
  registration: Registration;
  ticket: Proof & Binding & { client_name: string; state?: string | undefined; ongoing?: boolean };
  code: Proof & Grant & { nonce: string; refreshNonce?: string };
  access: Grant;
  refresh: Binding & { nonce: string };
  grantId: { reference: string };
};

export function createOAuth(config: Settings, gateway: Gateway) {
  const origin = config.APP_ORIGIN;
  const resource = origin + "/mcp";
  const key = new Uint8Array(
    hkdfSync(
      "sha256",
      Buffer.from(config.SESSION_KEY, "hex"),
      "tracker-mcp-v1",
      JSON.stringify([origin, config.OIDC_ISSUER, config.OIDC_CLIENT_ID, config.GATEWAY_ORIGIN]),
      32,
    ),
  );

  // Self-contained envelopes. No Google credentials or browser session material
  // enter any of these payloads. A client id is public, never an access token.
  function seal<K extends keyof Payloads>(kind: K, data: Payloads[K], exp?: number) {
    const jwt = new EncryptJWT({ ...data })
      .setProtectedHeader({ alg: "dir", enc: "A256GCM" })
      .setAudience(resource)
      .setSubject(kind);
    if (exp !== undefined) jwt.setExpirationTime(exp);
    return jwt.encrypt(key);
  }
  async function open<K extends keyof Payloads>(kind: K, value?: string) {
    if (!value || value.length > 8192) return;
    try {
      const { payload } = await jwtDecrypt<Payloads[K]>(value, key, {
        audience: resource,
        subject: kind,
        requiredClaims: ["ticket", "code", "access"].includes(kind) ? ["exp"] : [],
        keyManagementAlgorithms: ["dir"],
        contentEncryptionAlgorithms: ["A256GCM"],
      });
      return payload;
    } catch {
      return;
    }
  }

  const protectedResource = {
    resource,
    authorization_servers: [origin],
    scopes_supported: [scope],
    bearer_methods_supported: ["header"],
  };
  const issuer = {
    issuer: origin,
    authorization_endpoint: origin + "/oauth/authorize",
    token_endpoint: origin + "/oauth/token",
    registration_endpoint: origin + "/oauth/register",
    response_types_supported: ["code"],
    code_challenge_methods_supported: ["S256"],
    grant_types_supported: grants,
    token_endpoint_auth_methods_supported: methods,
    scopes_supported: [scope, "offline_access"],
  };

  async function register(req: Request, res: Response) {
    const check = metadata.safeParse(req.body);
    if (!check.success) {
      const invalidUri = check.error.issues.some((i) => i.path[0] === "redirect_uris");
      return res.status(400).json({ error: invalidUri ? "invalid_redirect_uri" : "invalid_client_metadata" });
    }
    const data = check.data;
    if (data.scope !== scope && !data.grant_types.includes("refresh_token"))
      return res.status(400).json({ error: "invalid_client_metadata" });
    const secret = data.token_endpoint_auth_method === "none" ? undefined : random();
    const client_id = await seal("registration", { ...data, ...(secret && { secretHash: digest(secret) }) });
    if (client_id.length > 4096) return res.status(400).json({ error: "invalid_client_metadata" });
    res.status(201).json({
      ...data,
      client_id,
      client_id_issued_at: now(),
      ...(secret && { client_secret: secret, client_secret_expires_at: 0 }),
    });
  }

  async function authorize(req: Request, res: Response) {
    const check = authorization.safeParse(req.query);
    if (!check.success) return res.status(400).json({ error: "invalid_request" });
    const { client_id, redirect_uri, code_challenge, state, resource: target } = check.data;
    const client = await open("registration", client_id);
    if (!client?.redirect_uris.includes(redirect_uri) || reserved(client.client_name))
      return res.status(400).json({ error: "invalid_request" });
    if (target !== undefined && target !== resource) return res.status(400).json({ error: "invalid_target" });
    const ongoing = client.grant_types.includes("refresh_token");
    const offline = (check.data.scope ?? client.scope) !== scope;
    if (offline && !ongoing) return res.status(400).json({ error: "invalid_scope" });
    const ticket = await seal(
      "ticket",
      {
        agentToken: random(),
        client: digest(client_id),
        client_name: client.client_name,
        ongoing,
        offline,
        redirect_uri,
        challenge: code_challenge,
        state,
      },
      now() + 240,
    );
    res.redirect(303, "/#authorize=" + ticket);
  }

  // Browser routes already require a signed-in, fresh session and CSRF proof.
  async function browserCall(name: string, input: unknown, idToken: string) {
    if (!Object.hasOwn(browser, name)) return { status: 404, body: { error: "not_found" } };
    const invalid = { status: 400, body: { error: "invalid" } };
    if (name === "grants_list") {
      const reply = await gateway(name, input, { idToken });
      if (reply.status !== 200) return reply;
      const { grants } = gatewayBrowser.grants_list.output.parse(reply.body);
      const rows = await Promise.all(
        grants
          .filter((row) => row.revoked_at === null)
          .map(async ({ request_code, ...row }) => ({
            ...row,
            client_name: displayName(row.client_name),
            expires_at: expiry(row.expires_at),
            // The encrypted revoke handle changes on every read. Match stale
            // rows without exposing the gateway code or depending on a name.
            connection_id: Buffer.from(hkdfSync("sha256", key, "grant-row", request_code, 32)).toString("hex"),
            id: await seal("grantId", { reference: request_code }),
          })),
      );
      return { status: 200, body: { grants: rows } };
    }
    if (name === "revoke_access") {
      const check = browser.revoke_access.input.safeParse(input);
      const grant = check.success && (await open("grantId", check.data.id));
      if (!grant) return invalid;
      return gateway(name, { code: grant.reference }, { idToken });
    }
    if (name !== "consent_review" && name !== "consent_decide") return gateway(name, input, { idToken });
    const check = browser[name].input.safeParse(input);
    if (!check.success) return invalid;
    const ticket = await open("ticket", check.data.ticket);
    if (!ticket || reserved(ticket.client_name)) return invalid;
    const { agentToken, client, client_name, state, redirect_uri, challenge } = ticket;
    if (!("decision" in check.data)) {
      return {
        status: 200,
        body: {
          client_name,
          redirect_uri,
          ongoing: ticket.ongoing === true,
          expires_at: new Date(ticket.exp! * 1000).toISOString(),
        },
      };
    }
    // A pre-upgrade ticket and a cached 24-hour dialog must never authorize
    // ongoing access. The signed request and the user's action must agree.
    const { decision } = check.data;
    if (decision !== "cancel" && (decision === "approve_ongoing") !== (ticket.ongoing === true))
      return invalid;
    // Only a decision allocates a grant. The ticket fixes its random token,
    // so concurrent decisions cannot bind it to two accounts.
    const first = decision === "approve_ongoing" ? random() : undefined;
    const requestName = first ? approvalName(agentToken, first, client_name) : client_name;
    const pending = await gateway("agent_request_access", { client_name: requestName }, { agentToken });
    if (pending.status !== 200) return pending;
    if (ticket.exp! <= now()) return invalid;
    const dest = new URL(redirect_uri);
    if (state !== undefined) dest.searchParams.set("state", state);
    if (decision === "cancel") {
      // Leave the inaccessible request unapproved. Its five-minute lifetime
      // outlasts the ticket. Explicit gateway cancellation could prune it early.
      dest.searchParams.set("error", "access_denied");
    } else {
      const { request_code: code } = agent.agent_request_access.output.parse(pending.body);
      const outcome = await gateway("connection_request", { code, decision: "approve" }, { idToken });
      if (outcome.status !== 200) return outcome;
      const approved = gatewayBrowser.connection_request.output.parse(outcome.body);
      // Only the migration can confirm ongoing access by returning both
      // the original name and the reserved expiry. A plain echo from an
      // older gateway receives the same finite token as a legacy approval.
      const permanent = expiry(approved.expires_at) === null;
      if (
        approved.request_code !== code ||
        (permanent ? !first || approved.client_name !== client_name : approved.client_name !== requestName)
      )
        return { status: 502, body: { error: "unavailable" } };
      const until = permanent
        ? null
        : Math.min(now() + 86400, Math.floor(Date.parse(approved.expires_at) / 1000));
      dest.searchParams.set(
        "code",
        await seal(
          "code",
          {
            agentToken,
            client,
            redirect_uri,
            challenge,
            until,
            nonce: random(),
            ...(permanent && first && { refreshNonce: first, offline: ticket.offline === true }),
          },
          Math.min(until ?? Infinity, now() + 90),
        ),
      );
    }
    return { status: 200, body: { redirect_uri: dest.href } };
  }

  async function authenticateClient(header: string | undefined, body: z.output<typeof tokenRequest>) {
    let { client_id, client_secret } = body;
    if (header !== undefined) {
      if (!/^Basic [A-Za-z0-9+/]+=*$/i.test(header) || client_id || client_secret) return;
      const pair = Buffer.from(header.slice(6), "base64").toString().split(":");
      if (pair.length !== 2 || !pair[1]) return;
      [client_id, client_secret] = pair;
    }
    const registration = await open("registration", client_id);
    if (!registration || !client_id) return;
    const method = header ? "client_secret_basic" : client_secret ? "client_secret_post" : "none";
    if (method !== registration.token_endpoint_auth_method) return;
    if (
      client_secret &&
      (!registration.secretHash ||
        !timingSafeEqual(Buffer.from(digest(client_secret)), Buffer.from(registration.secretHash)))
    )
      return;
    return { client: digest(client_id), renewable: registration.grant_types.includes("refresh_token") };
  }

  async function active({ agentToken, until }: Grant) {
    if (until !== null && until <= now()) return;
    const result = await gateway("agent_status", {}, { agentToken });
    if (result.status === 429 || result.status >= 500) throw Error();
    if (result.status !== 200) return;
    const status = agent.agent_status.output.parse(result.body);
    if (status.status !== "connected") return;
    const expires_at = expiry(status.expires_at);
    if (until === null) return expires_at === null ? { ...status, expires_at } : undefined;
    if (expires_at !== null && Date.parse(expires_at) > Date.now()) return status;
  }

  async function token(req: Request, res: Response) {
    if (typeof req.body?.grant_type === "string" && !grants.includes(req.body.grant_type))
      return res.status(400).json({ error: "unsupported_grant_type" });
    const check = tokenRequest.safeParse(req.body);
    if (!check.success) return res.status(400).json({ error: "invalid_request" });
    const body = check.data;
    const auth = await authenticateClient(req.get("Authorization"), body);
    if (!auth)
      return res.set("WWW-Authenticate", 'Basic realm="MCP"').status(401).json({ error: "invalid_client" });
    const { client, renewable } = auth;
    if (body.resource !== undefined && body.resource !== resource)
      return res.status(400).json({ error: "invalid_target" });
    const invalid = () => res.status(400).json({ error: "invalid_grant" });
    const unavailable = () => res.status(503).json({ error: "temporarily_unavailable" });

    async function issueRenewable(agentToken: string, nonce: string, offline: boolean) {
      const access_token = await seal("access", { agentToken, client, until: null }, now() + accessLifetime);
      const refresh_token = await seal("refresh", { agentToken, client, nonce, offline });
      return res.set("Pragma", "no-cache").json({
        token_type: "Bearer",
        scope: offline ? "journal offline_access" : scope,
        access_token,
        refresh_token,
        expires_in: accessLifetime,
      });
    }
    const requestsOffline = body.scope !== undefined && body.scope !== scope;
    if (body.grant_type === "refresh_token") {
      const grant = await open("refresh", body.refresh_token);
      if (!renewable || !grant || grant.client !== client || (requestsOffline && !grant.offline))
        return invalid();
      if (!(await active({ ...grant, until: null }))) return invalid();
      // The migration compares and replaces the current digest in the same
      // transaction as this insert. Never approve the temporary request.
      const next = random();
      const rotated = await gateway(
        "agent_request_access",
        { client_name: rotationName(grant.nonce, next) },
        { agentToken: grant.nonce },
      );
      if (rotated.status === 409) return invalid();
      if (rotated.status !== 200) return unavailable();
      return issueRenewable(grant.agentToken, next, grant.offline === true && body.scope !== scope);
    }
    const grant = await open("code", body.code);
    if (
      !grant ||
      grant.client !== client ||
      (requestsOffline && !grant.offline) ||
      body.redirect_uri !== grant.redirect_uri ||
      digest(body.code_verifier) !== grant.challenge
    )
      return invalid();

    const { agentToken } = grant;
    const status = await active(grant);
    if (!status) return invalid();
    // A five-minute reservation is sufficient only for the 90-second
    // authorization code. Its nonce is independent of the refresh secret.
    const used = await gateway(
      "agent_request_access",
      { client_name: "OAuth exchange" },
      { agentToken: grant.nonce },
    );
    if (used.status === 409) return invalid();
    if (used.status !== 200) return unavailable();
    const time = now();
    if (grant.exp! <= time) return invalid();
    if (grant.until === null) {
      if (!renewable || !grant.refreshNonce) return invalid();
      return issueRenewable(agentToken, grant.refreshNonce, grant.offline === true && body.scope !== scope);
    }
    if (!status.expires_at) return invalid();
    const until = Math.min(grant.until, Math.floor(Date.parse(status.expires_at) / 1000));
    if (until <= time) return invalid();
    const access_token = await seal("access", { agentToken, client, until }, until);
    res
      .set("Pragma", "no-cache")
      .json({ token_type: "Bearer", scope, access_token, expires_in: until - time });
  }

  async function bearer(req: Request, res: Response) {
    const token = /^Bearer ([\w.-]+)$/i.exec(req.get("Authorization") ?? "")?.[1];
    const grant = await open("access", token);
    const status = grant && (await active(grant));
    if (status && grant) return { agentToken: grant.agentToken, status };
    const challenge = 'Bearer resource_metadata="' + origin + publicMetadata + '", scope="' + scope + '"';
    res
      .set("WWW-Authenticate", challenge + (req.headers.authorization ? ', error="invalid_token"' : ""))
      .status(401)
      .json({ error: "unauthorized" });
  }

  return { origin, protectedResource, issuer, register, authorize, browserCall, token, bearer };
}
