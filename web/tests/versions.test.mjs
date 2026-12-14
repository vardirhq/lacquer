/** Saved masters stay local to a song. A comparison changes monitoring only. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function load(page, file) {
  await page.goto("/master.html");
  await page.setInputFiles("#file", file);
  await page.waitForSelector("#view-results");
  await page.click("#versions summary");
}

async function save(page, name, id = "#version-save") {
  await page.fill("#version-name", name);
  await page.click(id);
  assert.ok((await page.innerText("#version-note")).includes("Saved"));
}

async function download(page) {
  const file = page.waitForEvent("download");
  await page.click("#download");
  return readFile(await (await file).path());
}

async function change(page, id) {
  await page.click(id);
  await page.waitForSelector("#version-tools:not([disabled])");
}

async function compare(page) {
  const before = await page.innerText("#loud-master-value");
  await page.click("#play");
  await change(page, '#version-list li[data-name="Bright chorus"] [data-act=compare]');
  await page.waitForSelector("#comparison");
  assert.equal(await page.getAttribute("#play", "aria-label"), "Pause");
  assert.equal(await page.innerText("#loud-original-value"), before);
  await page.click("#ab-original");
  assert.equal(await page.textContent("#wave-label"), "A · Before");
  await page.click("#play");
  await page.locator("#versions").scrollIntoViewIfNeeded();
  await page.screenshot({ path: "screenshots/versions-desktop.png" });
  const output = await download(page);
  await page.click("#comparison-end");
  assert.equal(await page.innerText("#ab-original"), "Original");
  await change(page, "#version-undo");
  assert.equal(await page.getAttribute('[data-setting="target"] [data-value="-16"]', "aria-pressed"), "true");
  return output;
}

async function reference(page, tone) {
  await page.goto("/master.html");
  await page.setInputFiles("#ref-file", tone(330));
  await page.waitForSelector("#ref-loaded");
  await page.setInputFiles("#file", tone(550));
  await page.waitForSelector("#view-results");
  await page.click("#versions summary");
  await save(page, "Matched");
  await load(page, tone(550));
  await page.click('#version-list li[data-name="Matched"] [data-act=apply]');
  assert.match(await page.innerText("#version-note"), /same reference/);
}

/** A saved item this version can't read is skipped; a setting Adjust doesn't offer is left out. */
async function unreadable(page, file) {
  await page.evaluate(() => {
    const good = { name: "Old", settings: { target: -14, width: 7, future: 1 }, gains: {}, engine: "x", savedAt: 1 };
    localStorage.setItem("lacquer.master.v1.presets", JSON.stringify([good, { name: 3 }]));
  });
  await load(page, file);
  assert.equal(await page.locator('#version-list li[data-name="Old"]').count(), 1);
  assert.match(await page.innerText("#version-note"), /1 saved item couldn't be read/);
  assert.match(await page.innerText('#version-list li[data-name="Old"]'), /earlier engine/);
  await change(page, '#version-list li[data-name="Old"] [data-act=apply]');
  assert.equal(await page.getAttribute('[data-setting="target"] [data-value="-14"]', "aria-pressed"), "true");
}

export default async function versions(page, { tone }) {
  const file = tone(440);
  await load(page, file);
  await change(page, '[data-setting="target"] [data-value="-9"]');
  await save(page, "Bright chorus");
  const expected = await download(page);
  await change(page, '[data-setting="target"] [data-value="-16"]');
  const output = await compare(page);
  assert.ok(expected.equals(output), "Comparing A must still export the restored B render");
  await save(page, "Quiet mix", "#version-preset");
  await page.setViewportSize({ width: 390, height: 844 });
  await load(page, { ...file, name: "renamed.wav" });
  assert.equal(await page.locator('#version-list li[data-kind=version][data-name="Bright chorus"]').count(), 1);
  await page.locator("#versions summary").evaluate((el) => el.scrollIntoView({ block: "start" }));
  await page.screenshot({ path: "screenshots/versions-phone.png" });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), 390);
  await load(page, { ...tone(220), name: file.name });
  assert.equal(await page.locator("#version-list li[data-kind=version]").count(), 0);
  await change(page, '#version-list li[data-name="Quiet mix"] [data-act=apply]');
  assert.equal(await page.getAttribute('[data-setting="target"] [data-value="-16"]', "aria-pressed"), "true");
  await page.click('#version-list li[data-name="Quiet mix"] [data-act=delete]');
  await page.click(".ask button[value=yes]");
  await page.waitForFunction(() => !document.querySelector("#version-list li"));
  await unreadable(page, file);
  await reference(page, tone);
}
