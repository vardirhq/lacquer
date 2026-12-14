/** A failed replacement must preserve both the arrangement and its original audio. */
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

async function backup(page) {
  await page.click("#project-menu");
  const download = page.waitForEvent("download");
  await page.click("#project-save");
  return readFile(await (await download).path());
}

async function verify(page, original) {
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll(".track-row").length === 2);
  const copy = await backup(page);
  const start = copy.indexOf("RIFF");
  assert.ok(start > 0);
  assert.ok(copy.subarray(start).equals(original.subarray(original.indexOf("RIFF"))));
}

export default async function recovery(page, { studio }) {
  await studio(page);
  page.on("dialog", (d) => d.accept());
  const file = await backup(page);
  // Abort after the deletes have been queued, before the transaction commits.
  await page.evaluate(() => {
    const remove = IDBObjectStore.prototype.delete;
    IDBObjectStore.prototype.delete = function (key) {
      const request = remove.call(this, key);
      if (this.name === "studio-projects") queueMicrotask(() => this.transaction.abort());
      return request;
    };
  });
  await page.click("#project-menu");
  await page.click("#project-new");
  await page.getByText("Studio couldn't save the project.").waitFor();
  await verify(page, file);
  // Keep the header and first clip valid so decoding fails partway through staging.
  const broken = Buffer.from(file);
  const second = broken.lastIndexOf("RIFF");
  assert.ok(second > file.indexOf("RIFF"));
  broken.fill(0, second);
  await page.setInputFiles("#project-file", {
    name: "damaged.lacquer",
    mimeType: "application/octet-stream",
    buffer: broken,
  });
  await page
    .locator("#studio-status")
    .filter({ hasText: /decode/i })
    .waitFor();
  await verify(page, file);
}
