/** Silence requires confirmation only for missing audio that would play. */
import assert from "node:assert/strict";

export default async function missingFiles(page, { studio }) {
  await studio(page);
  await page.evaluate(async () => {
    const db = await new Promise((resolve, reject) => {
      const open = indexedDB.open("lacquer");
      open.addEventListener("success", () => resolve(open.result));
      open.addEventListener("error", () => reject(open.error));
    });
    const tx = db.transaction("studio-sources", "readwrite");
    tx.objectStore("studio-sources").clear();
    await new Promise((resolve, reject) => {
      tx.addEventListener("complete", resolve);
      tx.addEventListener("abort", () => reject(tx.error));
    });
    db.close();
  });
  await page.reload();
  await page.locator("#studio-status").filter({ hasText: "silent" }).waitFor();
  await page.getByRole("button", { name: "Mute 440Hz", exact: true }).first().click();
  await page.click("#export");
  for (const id of ["#export-master", "#export-download"]) {
    await page.click(id);
    const warning = await page.locator(".ask[open] p").innerText();
    await page.click(".ask[open] button[value=no]");
    await page.locator(".ask").waitFor({ state: "detached" });
    assert.match(warning, /220Hz/);
    assert.doesNotMatch(warning, /440Hz/);
    assert.ok(await page.isVisible("#export-dialog"));
  }
}
