import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { UnauthorizedError } from "@modelcontextprotocol/sdk/client/auth.js";

// Let the installed SDK discover endpoints and generate its own PKCE proof.
// Only simulate the browser's navigation and return to the client.
export async function beginRemote(
  t,
  origin,
  method = "none",
  redirectUrl = "http://127.0.0.1:46991/callback",
  grantTypes = ["authorization_code", "refresh_token"],
) {
  const state = randomUUID();
  const saved = {};
  const authProvider = {
    redirectUrl,
    clientMetadata: {
      redirect_uris: [redirectUrl],
      client_name: "Test client",
      grant_types: grantTypes,
      response_types: ["code"],
      token_endpoint_auth_method: method,
    },
    state: () => state,
    clientInformation: () => saved.registration,
    saveClientInformation: (value) => {
      saved.registration = value;
    },
    tokens: () => saved.tokens,
    saveTokens: (value) => {
      saved.tokens = value;
    },
    redirectToAuthorization: (url) => {
      saved.url = url;
    },
    saveCodeVerifier: (value) => {
      saved.verifier = value;
    },
    codeVerifier: () => saved.verifier,
  };
  const endpoint = new URL(origin + "/mcp");
  const transport = new StreamableHTTPClientTransport(endpoint, { authProvider });
  const initial = new Client({ name: "Discovery", version: "1" });
  await assert.rejects(initial.connect(transport), UnauthorizedError);
  await initial.close();
  assert.equal(saved.url.origin, origin);
  assert.equal(saved.url.searchParams.get("resource"), endpoint.href);
  assert.equal(saved.url.searchParams.get("code_challenge_method"), "S256");
  const response = await fetch(saved.url, { redirect: "manual" });
  assert.equal(response.status, 303);
  const location = response.headers.get("location");
  assert.match(location, /^\/#authorize=[\w.-]+$/);
  const ticket = location.slice("/#authorize=".length);
  async function approve(db) {
    const review = await db("consent_review", { ticket });
    assert.equal(review.client_name, authProvider.clientMetadata.client_name);
    assert.equal(review.redirect_uri, redirectUrl);
    const decision = review.ongoing ? "approve_ongoing" : "approve";
    const { redirect_uri } = await db("consent_decide", { ticket, decision });
    const callback = new URL(redirect_uri);
    assert.equal(callback.searchParams.get("state"), state);
    assert.equal(callback.origin, new URL(redirectUrl).origin);
    return callback.searchParams.get("code");
  }
  async function finish(code) {
    await transport.finishAuth(code);
    return connectRemote(t, origin, saved.tokens.access_token);
  }
  return { ticket, state, saved, approve, finish, authProvider };
}

export async function connectRemote(t, origin, credential) {
  const client = new Client({ name: "Test agent", version: "1" });
  const options = typeof credential === "string"
    ? { requestInit: { headers: { Authorization: "Bearer " + credential } } }
    : { authProvider: credential };
  const transport = new StreamableHTTPClientTransport(new URL(origin + "/mcp"), options);
  await client.connect(transport);
  t.after(() => client.close());
  assert.equal(transport.sessionId, undefined);
  async function call(name, args = {}, error = false) {
    const reply = await client.callTool({ name, arguments: args });
    assert.equal(!!reply.isError, error, name);
    return JSON.parse(reply.content[0].text);
  }
  return Object.assign(call, { client });
}

export async function remote(t, origin, db, method) {
  const flow = await beginRemote(t, origin, method);
  return flow.finish(await flow.approve(db));
}
