/**
 * A split that stops part way carries on: reload the Stems page in the middle
 * of a split, choose the unfinished song, and it picks up from the kept
 * segments. Needs the stems model in public/stems (CI builds it).
 */
import assert from "node:assert/strict";

const RATE = 44100;
const SECONDS = 20;

/** A faded, stereo 16-bit WAV with a bass line, a melody and noise hits, so the model has something to split. */
function song() {
  const frames = SECONDS * RATE;
  const wav = Buffer.alloc(44 + 4 * frames);
  wav.write("RIFF");
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write("WAVEfmt ", 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(2, 22);
  wav.writeUInt32LE(RATE, 24);
  wav.writeUInt32LE(4 * RATE, 28);
  wav.writeUInt16LE(4, 32);
  wav.writeUInt16LE(16, 34);
  wav.write("data", 36);
  wav.writeUInt32LE(wav.length - 44, 40);
  let seed = 1;
  const noise = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
  for (let i = 0; i < frames; i++) {
    const t = i / RATE;
    const fade = Math.min(1, i / 4096, (frames - i - 1) / 4096);
    const beat = t % 0.5;
    const hit = beat < 0.08 ? noise() * Math.exp(-beat * 40) : 0;
    const bass = Math.sin(2 * Math.PI * (t % 2 < 1 ? 55 : 73.4) * t);
    const melody = Math.sin(2 * Math.PI * [440, 494, 523, 587][Math.floor(t * 2) % 4] * t);
    const x = fade * (0.3 * hit + 0.25 * bass + 0.15 * melody);
    wav.writeInt16LE(Math.round(12000 * (x + 0.05 * melody)), 44 + i * 4);
    wav.writeInt16LE(Math.round(12000 * (x - 0.05 * melody)), 46 + i * 4);
  }
  return { name: "carry-on.wav", mimeType: "audio/wav", buffer: wav };
}

const percent = (p, pattern) =>
  p.evaluate((source) => {
    const m = document.querySelector("#work-status")?.textContent?.match(new RegExp(source));
    return m ? Number(m[1]) : 0;
  }, pattern);

export default async function resume(page, { baseURL }) {
  const context = await page.context().browser().newContext({ baseURL, reducedMotion: "reduce" });
  try {
    const p = await context.newPage();
    const errors = [];
    p.on("pageerror", (err) => errors.push(err.message));
    const model = await p.request.get("/stems/model.json");
    // Vite can serve index.html for missing assets during local previews.
    if (!model.ok() || model.headers()["content-type"]?.includes("text/html")) {
      console.log("  skipped: no stems model in this build");
      return;
    }
    await p.goto("/stems.html");
    await p.waitForFunction(() => crossOriginIsolated, null, { timeout: 60_000 });
    await p.click("#stem-mode .chip[data-value=six]");
    await p.setInputFiles("#file", song());
    await p.waitForFunction(() => /(\d+)% done/.exec(document.querySelector("#work-status")?.textContent ?? ""), null, {
      timeout: 300_000,
    });
    while ((await percent(p, "(\\d+)% done")) < 40) await p.waitForTimeout(250);
    await p.reload();
    await p.waitForFunction(() => crossOriginIsolated);
    const row = p.locator("[data-unfinished]:not([data-action])");
    assert.match(await row.innerText(), /% split, not finished/);
    await row.click();
    await p.locator("#work-status").filter({ hasText: "from last time" }).waitFor({ timeout: 120_000 });
    await p.waitForSelector("#view-stems:not([hidden])", { timeout: 300_000 });
    await p.click("#another");
    await p.waitForSelector("#saved:not([hidden])");
    assert.equal(await p.locator("[data-unfinished]").count(), 0);
    assert.deepEqual(errors, []);
  } finally {
    await context.close();
  }
}
