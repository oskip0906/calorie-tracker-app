import assert from "node:assert/strict";
import { startDemo } from "../scripts/demo.mjs";

export function cookie(response, name) {
  return response.headers
    .getSetCookie()
    .find((s) => s.startsWith(name + "="))
    ?.split(";")[0];
}

// Apply headers in arrival order, as a browser does even for late replies.
export function applyCookies(response, previous = "") {
  const jar = new Map();
  for (const item of [...previous.split("; "), ...response.headers.getSetCookie()]) {
    const [name, value] = item.split(";")[0].split("=");
    if (value) jar.set(name, value);
    else jar.delete(name);
  }
  return [...jar].map(([name, value]) => name + "=" + value).join("; ");
}

export async function fixture(t, options) {
  const demo = await startDemo(options);
  t.after(demo.close);
  return browserFlow(demo);
}

export function browserFlow(demo) {
  const { origin, config } = demo;

  async function begin(account = "alice") {
    const start = await fetch(origin + "/api/login", { redirect: "manual" });
    const login = cookie(start, "tracker-login");
    assert.ok(login, "Expected the login cookie");
    const url = new URL(start.headers.get("location"));
    assert.equal(url.origin, config.OIDC_ISSUER);
    const page = await fetch(url, { redirect: "error" });
    const picker = (await page.text()).match(/name="(request|tx)" value="([\w-]+)"/);
    assert.ok(picker, "Expected a local account picker");
    const choice = picker[1] === "tx" ? { sub: account, tx: picker[2] } : { account, request: picker[2] };
    const consent = await fetch(url.origin + "/authorize", {
      method: "POST",
      redirect: "manual",
      headers: { Origin: url.origin },
      body: new URLSearchParams(choice),
    });
    assert.ok([302, 303].includes(consent.status));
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
    const session = applyCookies(response);
    assert.ok(cookie(response, "tracker-session"), "Expected the session cookie");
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
