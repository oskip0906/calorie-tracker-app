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
  async function confirm(label) {
    const button = "document.querySelector('dialog .actions button:last-child:enabled')";
    await until(`${button}?.textContent === "${label}"`);
    await run(button + ".click()");
  }

  await send("Page.navigate", { url: origin });
  await click(".access button.primary");
  await click('button[data-sub="fresh-1"]');
  await fill("zone", "UTC");
  await click(".access button.primary:enabled");
  await click("#add:enabled");
  await fill("label", "Test breakfast");
  await fill("food0", "Toast");
  await fill("portion0", "1 slice");
  await fill("kcal0", "115");
  await confirm("Review meal");
  await confirm("Save meal");
  await click('button[aria-label="Edit Test breakfast"]:enabled');
  await fill("label", "Updated breakfast");
  await confirm("Review changes");
  await confirm("Save changes");
  await click('button[aria-label="Delete Updated breakfast"]:enabled');
  await confirm("Delete meal");
  await until("!document.querySelector('dialog, summary') && document.querySelector('#add:enabled')");
  assert.equal(await run("document.cookie.includes('tracker-')"), false);

  return async (day) => {
    await click("#nav-history");
    await click('button[aria-label^="Choose end date"]');
    await run(`document.querySelector('#date-picker input').value = "${day}"`);
    await click('button[form="date-picker"]');
    await until(`document.getElementById('day-${day}')`);
    assert.equal(await run("document.querySelector('.meal-list, #add, .meal')"), null);
    await click("#day-" + day);
    await until("document.querySelectorAll('summary').length === 20");
    await click(".meal-list > button.outline:enabled");
    await until("document.querySelectorAll('summary').length === 22");
    assert.equal(await run("new Set([...document.querySelectorAll('summary')].map(s => s.id)).size"), 22);
  };
}
