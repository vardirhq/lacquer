/** Check the tool menu, responsive layouts and file handoff from Home. */
import assert from "node:assert/strict";

export default async function home(page, { tone }) {
  for (const width of [1440, 768, 320]) {
    await page.setViewportSize({ width, height: 844 });
    await page.goto("/");
    await page.evaluate(() => document.fonts.ready);
    const toggle = page.locator(".tool-toggle");
    await toggle.press("Enter");
    assert.equal(await page.locator("#tool-menu:popover-open a").count(), 8);
    await page.keyboard.press("Tab");
    assert.equal(await page.locator("#tool-menu a:focus").count(), 1);
    await page.keyboard.press("Escape");
    assert.ok(await toggle.evaluate((button) => button === document.activeElement));
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
    await page.setInputFiles("#file", { ...tone(440), name: "mix".repeat(45) + ".wav" });
    await page.waitForSelector("#well-actions-chosen");
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), width);
  }
  await page.click('[data-open="master.html"]');
  await page.waitForSelector("#view-results");
}
