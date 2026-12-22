import assert from "node:assert/strict";
import { startDemo } from "../scripts/demo.mjs";

export function cookie(response, name) {
  return response.headers
    .getSetCookie()
    .find((s) => s.startsWith(name + "="))
    ?.split(";")[0];
}

export async function fixture(t, options) {
  const demo = await startDemo(options);
  t.after(demo.close);
  const { origin, config } = demo;

  async function begin(account = "alice") {
    const start = await fetch(origin + "/api/login", { redirect: "manual" });
    const login = cookie(start, "tracker-login");
    assert.ok(login, "Expected the login cookie");
    const url = new URL(start.headers.get("location"));
    assert.equal(url.origin, config.OIDC_ISSUER);
    const page = await fetch(url, { redirect: "error" });
    const request = (await page.text()).match(/name="request" value="([\w-]+)"/)?.[1];
    assert.ok(request, "Expected a local account picker");
    const consent = await fetch(url.origin + "/authorize", {
      method: "POST",
      redirect: "manual",
      headers: { Origin: url.origin },
      body: new URLSearchParams({ account, request }),
    });
    assert.equal(consent.status, 303);
    const callback = new URL(consent.headers.get("location"));
    assert.equal(callback.origin, origin);
    return { login, callback, url, start };
  }
  async function finish({ login, callback }) {
    return fetch(callback, { headers: { Cookie: login }, redirect: "manual" });
  }
  async function signIn(account = "alice") {
    const response = await finish(await begin(account));
    assert.equal(response.headers.get("location"), "/");
    const session = cookie(response, "tracker-session");
    assert.ok(session, "Expected the session cookie");
    const info = await (await fetch(origin + "/api/session", { headers: { Cookie: session } })).json();
    assert.equal(info.authenticated, true);
    const headers = {
      "Content-Type": "application/json",
      "X-CSRF-Token": info.csrf,
      Origin: origin,
      Cookie: session,
    };
    function post(operation, input = {}) {
      return fetch(origin + "/api/browser/" + operation, {
        method: "POST",
        headers,
        body: JSON.stringify(input),
        redirect: "error",
      });
    }
    async function call(operation, input) {
      const result = await post(operation, input);
      assert.equal(result.status, 200, operation + " returned " + result.status);
      return result.json();
    }
    return Object.assign(call, { post, headers, info, response });
  }
  return { ...demo, begin, finish, signIn };
}
