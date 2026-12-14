/** Smoke test the production build with local, faded stereo audio. */
import assert from "node:assert/strict";
import { readdir, readFile } from "node:fs/promises";
import { chromium } from "playwright";
import { preview } from "vite";

function tone(hz) {
  const rate = 44100;
  const frames = 4 * rate;
  const wav = Buffer.alloc(44 + 4 * frames);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(4 * rate, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  for (let i = 0; i < frames; i++) {
    const fade = Math.min(1, i / 2048, (frames - i - 1) / 2048);
    const sample = Math.round(7000 * fade * Math.sin((2 * Math.PI * i * hz) / rate));
    wav.writeInt16LE(sample, 44 + i * 4);
    wav.writeInt16LE(sample, 46 + i * 4);
  }
  return { name: hz + "Hz.wav", mimeType: "audio/wav", buffer: wav };
}

async function master(page) {
  await page.goto("/master.html");
  await page.setInputFiles("#file", tone(440));
  await page.waitForSelector("#view-results");
  assert.ok((await page.innerText("#summary")).trim());
  for (const id of ["#ab-original", "#ab-master"]) {
    await page.click(id);
    assert.equal(await page.getAttribute(id, "aria-pressed"), "true");
  }
  const pending = page.waitForEvent("download");
  await page.click("#download");
  const wav = await readFile(await (await pending).path());
  assert.equal(wav.toString("ascii", 0, 4), "RIFF");
  assert.equal(wav.toString("ascii", 8, 12), "WAVE");
  assert.ok(wav.length > 44 && wav.subarray(44).some(Boolean));
}

async function analyze(page) {
  await page.goto("/analyze.html");
  await page.setInputFiles("#file", tone(330));
  await page.waitForSelector("#view-report");
  assert.ok((await page.innerText("#checks")).trim());
}

async function studio(page) {
  await page.goto("/studio.html");
  await page.setInputFiles("#file", [tone(220), tone(440)]);
  await page.waitForFunction(
    () => document.querySelectorAll(".track-row").length === 2 && localStorage.getItem("lacquer.studio.last"),
  );
  await page.reload();
  await page.waitForFunction(() => document.querySelectorAll(".track-row").length === 2);
}

async function check(browser, baseURL, phone) {
  const page = await browser.newPage({
    baseURL,
    serviceWorkers: "block",
    reducedMotion: "reduce",
    viewport: phone ? { width: 390, height: 844 } : { width: 1366, height: 900 },
    isMobile: phone,
    hasTouch: phone,
  });
  const errors = [];
  page.on("pageerror", (err) => errors.push(err.message));
  page.on("console", (msg) => {
    if (msg.type() === "error") errors.push(msg.text());
  });
  for (const test of [master, analyze, studio]) {
    const name = test.name + "-" + (phone ? "phone" : "desktop");
    console.log(name);
    try {
      await test(page);
      await page.evaluate(() => window.scrollTo(0, 0));
    } finally {
      await page.screenshot({ path: "screenshots/" + name + ".png", fullPage: true, animations: "disabled" });
    }
    assert.deepEqual(errors, []);
  }
  await page.close();
}

// Each regression gets its own storage and can use the same synthetic fixtures.
async function regressions(browser, baseURL) {
  for (const file of (await readdir(new URL(".", import.meta.url))).toSorted()) {
    if (process.env.ONLY && !file.startsWith(process.env.ONLY)) continue;
    if (!file.endsWith(".test.mjs")) continue;
    console.log(file);
    const page = await browser.newPage({
      baseURL,
      serviceWorkers: "block",
      reducedMotion: "reduce",
      viewport: { width: 1440, height: 900 },
    });
    const errors = [];
    page.on("pageerror", (err) => errors.push(err.message));
    try {
      const test = await import("./" + file);
      await test.default(page, { master, studio, tone, baseURL });
      assert.deepEqual(errors, []);
    } finally {
      await page.close();
    }
  }
}

const server = await preview({ preview: { host: "127.0.0.1", port: 4173, strictPort: true } });
try {
  const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
  try {
    for (const phone of [false, true]) await check(browser, server.resolvedUrls.local[0], phone);
    await regressions(browser, server.resolvedUrls.local[0]);
  } finally {
    await browser.close();
  }
} finally {
  await server.httpServer.close();
}
