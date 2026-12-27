import assert from "node:assert/strict";
import { createHash, X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { chrome } from "../browser/chrome.mjs";

export async function openJournal(t, origin) {
  // Trust only the disposable issuer's public key in this temporary profile.
  // The issuer certificate is first in the stack's two-certificate PEM bundle.
  const cert = new X509Certificate(await readFile(process.env.NODE_EXTRA_CA_CERTS));
  const key = cert.publicKey.export({ type: "spki", format: "der" });
  const { run, send, until, key: press } = await chrome(t, createHash("sha256").update(key).digest("base64"));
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
  async function confirmDialog(label) {
    const button = "document.querySelector('.teddy-dialog-footer button:last-child:enabled')";
    await until(`${button}?.textContent.trim() === "${label}"`);
    await run(button + ".click()");
  }

  await send("Page.navigate", { url: origin });
  await click(".access .teddy-button");
  await click('button[data-sub="fresh-1"]');
  await until("document.getElementById('zone')");
  await run("document.getElementById('zone').focus()");
  await fill("zone", "UTC");
  await until("document.querySelector('[role=option][data-highlighted]')?.textContent === 'UTC'");
  await press("Enter", 13);
  await until("!document.querySelector('[role=option]')");
  await click(".access .teddy-button:enabled");
  await click("#add:enabled");
  await fill("food0", "Toast");
  await fill("portion0", "1 slice");
  await fill("kcal0", "115");
  await click('.food-form button[type="submit"]:enabled');
  await until('document.querySelector(\'button[aria-label="Actions for Toast"]:enabled\')');
  await click('button[aria-label="Actions for Toast"]:enabled');
  await click('[role=menuitem][aria-label="Edit Toast"]');
  await fill("food0", "Updated toast");
  await click('.food-form button[type="submit"]:enabled');
  await until('document.querySelector(\'button[aria-label="Actions for Updated toast"]:enabled\')');
  await click('button[aria-label="Actions for Updated toast"]:enabled');
  await click('[role=menuitem][aria-label="Delete Updated toast"]');
  await confirmDialog("Delete");
  await until("!document.querySelector('.entry, .food-form, .teddy-dialog') && document.querySelector('#add:enabled')");
  assert.equal(await run("document.cookie.includes('tracker-')"), false);

  return async (day) => {
    await click("#nav-history");
    await until("location.hash === '#history'");
    // Reopen the history entry on that day, as the browser does on reload.
    await run(`history.replaceState({ ...history.state, day: "${day}" }, ""); location.reload()`);
    await until(`document.getElementById('day-${day}')`);
    assert.equal(await run("document.querySelector('.log, #add, .entry')"), null);
    await click("#day-" + day);
    await until("document.querySelectorAll('.entry-menu').length === 20");
    await click("#load-more:enabled");
    await until("document.querySelectorAll('.entry-menu').length === 22");
    assert.equal(await run("new Set([...document.querySelectorAll('[id^=\"meal-\"]')].map(s => s.id)).size"), 22);
  };
}
