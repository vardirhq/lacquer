/** Copies share audio. Switching, deleting and importing must leave other arrangements intact. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function backup(page) {
  const download = page.waitForEvent("download");
  await page.click("#project-save");
  return readFile(await (await download).path());
}

async function files(page) {
  return page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const request = indexedDB.open("lacquer");
      request.addEventListener("success", () => resolve(request.result));
      request.addEventListener("error", () => reject(request.error));
    });
    const count = db.transaction("studio-sources").objectStore("studio-sources").count();
    db.close();
    return new Promise((resolve, reject) => {
      count.addEventListener("success", () => resolve(count.result));
      count.addEventListener("error", () => reject(count.error));
    });
  });
}

async function projects(page, phone = false) {
  await page.click(phone ? "#m-project" : "#project-menu");
  await page.waitForSelector("#project-dialog[open]");
}

async function rename(page, name) {
  await page.fill("#library-name", name);
  await page.locator("#library-name").blur();
}

async function active(page, name) {
  await page.waitForFunction(
    (title) => document.querySelector("#project-name").value === title && !document.querySelector("#studio-app").inert,
    name,
  );
}

async function copy(page) {
  await projects(page);
  await rename(page, "Night drive");
  await page.click("#library-star");
  const original = await backup(page);
  await projects(page);
  await page.click("#project-copy");
  await active(page, "Night drive (copy)");
  assert.equal(await files(page), 2);
  await projects(page);
  await rename(page, "Alternate ending");
  await page.click("#project-new");
  await active(page, "Untitled project");
  await projects(page);
  await rename(page, "New single");
  await page.waitForSelector(".library-item");
  assert.equal(await page.locator(".library-item").first().getAttribute("aria-label"), "Open Night drive");
  await page.screenshot({ path: "screenshots/projects-desktop.png" });
  await page.fill("#project-search", "DRIVE");
  assert.equal(await page.locator(".library-item").count(), 1);
  await page.click('[aria-label="Open Night drive"]');
  await active(page, "Night drive");
  return original;
}

async function removeCopy(page) {
  await page.setViewportSize({ width: 390, height: 844 });
  await projects(page, true);
  await page.waitForSelector('[aria-label="Delete Alternate ending"]');
  await page.screenshot({ path: "screenshots/projects-phone.png" });
  const del = page.locator('[aria-label="Delete Alternate ending"]');
  await del.click();
  await page.click(".ask[open] button[value=no]");
  assert.ok(await del.isVisible());
  await del.click();
  await page.click(".ask[open] button[value=yes]");
  await del.waitFor({ state: "detached" });
  await page.reload();
  await active(page, "Night drive");
  assert.equal(await files(page), 2);
  await projects(page, true);
  assert.equal(await page.getAttribute("#library-star", "aria-pressed"), "true");
  return backup(page);
}

export default async function library(page, { studio }) {
  await studio(page);
  const original = await copy(page);
  const restored = await removeCopy(page);
  assert.ok(original.indexOf("RIFF") > 0);
  assert.ok(original.subarray(original.indexOf("RIFF")).equals(restored.subarray(restored.indexOf("RIFF"))));
  await projects(page, true);
  await rename(page, "Original");
  await page.click("#project-close");
  await page.setInputFiles("#project-file", {
    name: "backup.lacquer",
    mimeType: "application/octet-stream",
    buffer: original,
  });
  await active(page, "Night drive");
  await projects(page, true);
  await page.waitForSelector('[aria-label="Open Original"]');
  assert.equal(await files(page), 4);
}
