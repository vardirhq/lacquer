// Run from the repository root with web dependencies installed: node scripts/icons/render.mjs
import { readFileSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";

const { chromium } = createRequire(new URL("../../web/package.json", import.meta.url))("playwright");
const copper = `<defs>
  <linearGradient id="copper" x2=".8" y2="1">
    <stop stop-color="#ffc673"/><stop offset=".45" stop-color="#ff743a"/><stop offset="1" stop-color="#ed4824"/>
  </linearGradient>
</defs>`;

const grooves = Array.from({ length: 8 }, (_, i) => `<circle cx="50" cy="50" r="${23 + i * 3}"/>`).join("");
const detail = `<g fill="none" stroke="#641c09" opacity=".5" stroke-width=".8">${grooves}</g>
  <path d="M50 50L14 20A47 47 0 0 1 38 4ZM50 50L86 80A47 47 0 0 1 62 96Z" fill="#fff8cf" opacity=".26"/>
  <circle cx="50" cy="50" r="20" fill="#ffb25e"/>`;

// Keep the same silhouette, widening the cut for small sizes.
function record(variant) {
  const width = { app: 9, header: 12, favicon: 16 }[variant];
  const flat = variant === "favicon";
  return `${flat ? "" : copper}
  <circle cx="50" cy="50" r="48" fill="${flat ? "#ff713e" : "url(#copper)"}"/>
  ${variant === "app" ? detail : ""}
  <path d="M0 50H18C32 50 31 25 39 25S49 75 61 75S68 50 82 50H100" fill="none" stroke="#191a1c" stroke-width="${width}"/>`;
}

const svg = (width, height, art) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Lacquer">
  ${art.trim().replace(/^ +\n/gm, "")}
</svg>\n`;

const wordmark = readFileSync("scripts/icons/wordmark.svg", "utf8").replace(/^<svg[^>]*>|<\/svg>\s*$/g, "");
writeFileSync("web/public/logo.svg", svg(273, 64, `<g transform="scale(.64)">${record("header")}</g>${wordmark}`));
writeFileSync("web/public/favicon.svg", svg(100, 100, record("favicon")));

const icons = [
  ["icon-192.png", 192, 22],
  ["icon-512.png", 512, 22],
  ["maskable-512.png", 512, 0],
  ["apple-touch-icon.png", 180, 0],
];

const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
try {
  for (const [file, size, radius] of icons) {
    const page = await browser.newPage({ viewport: { width: size, height: size } });
    // The complete disc fits within the maskable safe circle (80% diameter).
    const art = svg(100, 100, `<rect width="100" height="100" rx="${radius}" fill="#191a1c"/>
      <g transform="translate(10 10) scale(.8)">${record("app")}</g>`);
    await page.setContent(`<body style="margin:0;background:transparent">${art}</body>`);
    await page.screenshot({ path: `web/public/icons/${file}`, omitBackground: true });
    await page.close();
  }
} finally {
  await browser.close();
}
