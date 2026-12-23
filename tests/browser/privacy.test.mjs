import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "../helpers.mjs";
import { chrome } from "./chrome.mjs";

test("the signed-out home links to privacy even when the access check fails", async (t) => {
  const { origin } = await fixture(t);
  const { run, send, size, until } = await chrome(t);
  await send("Network.enable");
  await size(320, 700);

  async function openPrivacy(heading, action, theme) {
    await until(`document.querySelector('h1')?.textContent === "${heading}"`);
    assert.equal(await run("document.title"), "Calorie Tracker");
    assert.match(await run("document.querySelector('.access button:enabled').innerText"), action);
    assert.match(
      await run("document.body.innerText"),
      /Calorie Tracker lets you log meals, add up calories and review your history\./,
    );
    const link = `document.querySelector('a[href="/privacy.html"]')`;
    assert.equal(await run(`${link}.innerText`), "Privacy");
    await run(`localStorage.setItem('calorie-theme', '${theme}')`);
    await send("Network.setBlockedURLs", { urls: ["*/api/*", "*/assets/*.js"] });
    await run(`${link}.click()`);
    await until("location.pathname === '/privacy.html' && document.readyState === 'complete'");
    assert.equal(await run("document.querySelector('h1').innerText"), "Privacy in Calorie Tracker");
    assert.equal(await run("document.title"), "Calorie Tracker");
    assert.equal(await run("getComputedStyle(document.documentElement).colorScheme"), theme);
    assert.ok(await run("document.documentElement.scrollWidth <= innerWidth"));
  }

  await send("Page.navigate", { url: origin });
  await openPrivacy("Your meal journal", /^Continue with /, "light");
  await send("Network.setBlockedURLs", { urls: ["*/api/session"] });
  await run(`document.querySelector('a[href="/"]').click()`);
  await openPrivacy("Journal unavailable", /^Retry$/, "dark");
});
