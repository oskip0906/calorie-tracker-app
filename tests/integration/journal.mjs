import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chrome } from "../browser/chrome.mjs";

export async function openJournal(t, origin) {
  // Trust only the disposable issuer's public key in this temporary profile.
  // The issuer certificate is first in the stack's two-certificate PEM bundle.
  const cert = new X509Certificate(await readFile(process.env.NODE_EXTRA_CA_CERTS));
  const key = cert.publicKey.export({ type: "spki", format: "der" });
  const { run, send, until } = await chrome(t, createHash("sha256").update(key).digest("base64"));
  async function click(selector) {
    const element = `document.querySelector('${selector}')`;
    await until(element);
    await run(element + ".click()");
  }
  async function fill(id, text) {
    await until(`document.getElementById('${id}')`);
    await run(`document.getElementById('${id}').select()`);
    await send("Input.insertText", { text });
  }
  async function confirmInline(label) {
    const button = "document.querySelector('.food-composer button:last-child:enabled')";
    await until(`${button}?.textContent.trim() === "${label}"`);
    await run(button + ".click()");
  }

  await send("Page.navigate", { url: origin });
  await click(".access button.primary");
  await click('button[data-sub="fresh-1"]');
  await fill("zone", "UTC");
  await click(".access button.primary:enabled");
  await click("#add:enabled");
  await fill("food0", "Toast");
  await fill("portion0", "1 slice");
  await fill("kcal0", "115");
  await click('.food-composer button[type="submit"]:enabled');
  await until('document.querySelector(\'button[aria-label="Actions for Toast"]:enabled\')');
  await click('button[aria-label="Actions for Toast"]:enabled');
  await click('button[aria-label="Edit Toast"]');
  await fill("food0", "Updated toast");
  await click('.food-composer button[type="submit"]:enabled');
  await until('document.querySelector(\'button[aria-label="Actions for Updated toast"]:enabled\')');
  await click('button[aria-label="Actions for Updated toast"]:enabled');
  await click('button[aria-label="Delete Updated toast"]');
  await confirmInline("Delete");
  await until("!document.querySelector('.food-row, .food-composer') && document.querySelector('#add:enabled')");
  assert.equal(await run("document.cookie.includes('tracker-')"), false);

  return async (day) => {
    await click("#nav-history");
    await until('document.querySelector(\'input[aria-label^="Choose end date"]\')');
    await run(`(() => {
      const input = document.querySelector('input[aria-label^="Choose end date"]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(input, "${day}");
      input.dispatchEvent(new Event("input", { bubbles: true }));
      input.dispatchEvent(new Event("change", { bubbles: true }));
    })()`);
    await until(`document.getElementById('day-${day}')`);
    assert.equal(await run("document.querySelector('.meal-list, #add, .food-row')"), null);
    await click("#day-" + day);
    await until("document.querySelectorAll('.food-row').length === 20");
    await click(".load-more-row button.outline:enabled");
    await until("document.querySelectorAll('.food-row').length === 22");
    assert.equal(await run("new Set([...document.querySelectorAll('[id^=\"meal-\"]')].map(s => s.id)).size"), 22);
  };
}
