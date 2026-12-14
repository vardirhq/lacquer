// Renders the app icons in web/public/icons from the disc in web/public/favicon.svg, with the browser Playwright
// drives. Run from the repository root: `node scripts/icons/render.mjs`. The PNGs are committed; rerun after a logo change.
import { readFileSync } from "node:fs";
import { chromium } from "playwright";

const BACKGROUND = "#101112";
const favicon = readFileSync("web/public/favicon.svg", "utf8");
// The disc and its stylus, without the favicon's rounded square.
const art = favicon.match(/<defs>[\s\S]*<\/defs>/)[0] + favicon.match(/<g transform[\s\S]*<\/g>/)[0].replace(/<g transform="[^"]*">/, "<g>");

/** The art on a full square, scaled to `share` of its width: maskable icons keep it inside the middle 80%. */
const square = (share) => {
  const s = share;
  const shift = 32 - 32 * s;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><rect width="64" height="64" fill="${BACKGROUND}"/>` +
    `<g transform="translate(${shift} ${shift}) scale(${s})">${art}</g></svg>`;
};

const ICONS = [
  { file: "icon-192.png", size: 192, svg: favicon },
  { file: "icon-512.png", size: 512, svg: favicon },
  { file: "maskable-512.png", size: 512, svg: square(0.6) },
  { file: "apple-touch-icon.png", size: 180, svg: square(0.8) },
];

const browser = await chromium.launch();
for (const { file, size, svg } of ICONS) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  const url = `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}`;
  await page.setContent(`<body style="margin:0;background:transparent"><img src="${url}" width="${size}" height="${size}"></body>`);
  await page.screenshot({ path: `web/public/icons/${file}`, omitBackground: true });
  console.log(file);
}
await browser.close();
