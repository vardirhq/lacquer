/** Decorative previews, independent of the audio engine. */
function draw(selector: string, bounds: string, content: string): void {
  document.querySelector(selector)!.innerHTML =
    `<svg viewBox="0 0 ${bounds}" width="100%" height="100%">${content}</svg>`;
}

function wave(count: number, seed: number): string {
  let path = "";
  for (let i = 0; i < count; i++) {
    const x = i / count;
    const envelope = Math.pow(Math.sin(Math.PI * x), 0.6);
    const pulse = Math.abs(Math.sin(i * 0.083 + seed)) * 0.32 + Math.abs(Math.sin(i * 1.827)) * 0.24;
    const h = Math.round(2 + envelope * (10 + 100 * pulse + 25 * Math.cos(i * 0.22 + seed)));
    path += `M${i * 4} ${-Math.abs(h)}v${2 * Math.abs(h)}`;
  }
  return path;
}

function signal(): void {
  draw(
    ".signal",
    "640 230",
    `
 <defs><linearGradient id="heat"><stop stop-color="#ffb348" stop-opacity=".1"/><stop offset=".25" stop-color="#ffb348"/><stop offset=".67" stop-color="#ff6433"/><stop offset="1" stop-color="#ff5829" stop-opacity=".2"/></linearGradient></defs>
 <path d="M0 115H640" stroke="#ff925c" opacity=".4"/>
 <path d="M0 14H640M0 216H640" stroke="#ac988c" stroke-dasharray="1 9" stroke-width="6" opacity=".5"/>
 <path d="${wave(160, 2)}" transform="translate(0 115)" stroke="url(#heat)" stroke-width="2.5" stroke-linecap="round"/>
 <path d="M369 12V218" stroke="#ffd8bb"/>
 <path d="M363 8h12l-6 9Z" fill="#ffd8bb"/>`,
  );
}

function meter(): void {
  let ticks = "";
  for (let i = 0; i <= 40; i++) {
    const angle = i * 2 - 40;
    ticks += `<path transform="rotate(${angle} 120 168)" d="M120 20v${i % 5 ? 6 : 12}" stroke="${i >= 30 ? "#ff6637" : "#ffc272"}" stroke-width="${i % 5 ? 1 : 2}"/>`;
    if (i % 5 === 0)
      ticks += `<text transform="rotate(${angle} 120 168)" x="120" y="46">${["−20", "−10", "−7", "−5", "−3", "−1", "0", "+1", "+3"][i / 5]}</text>`;
  }
  draw(
    ".vu",
    "240 120",
    `<g text-anchor="middle" font-size="10" fill="#ffd69e">${ticks}
 <text x="120" y="86" font-size="16" letter-spacing="2">VU</text></g>
 <path d="M118 121L170 19L122 121Z" fill="#ff6737"/>
 <circle cx="120" cy="124" r="17" fill="#292726" stroke="#625149"/>`,
  );
}

function timeline(): void {
  let clips = "";
  for (const [x, y, w, color] of [
    [6, 12, 95, "#ffc469"],
    [106, 12, 126, "#ffc469"],
    [34, 45, 139, "#ff7c52"],
    [178, 45, 54, "#ff7c52"],
    [6, 78, 70, "#d89863"],
    [81, 78, 125, "#d89863"],
  ] as const) {
    clips += `<g transform="translate(${x} ${y})" fill="${color}" stroke="${color}"><rect width="${w}" height="28" rx="3" fill-opacity=".18" stroke-opacity=".6"/><path transform="translate(2 14) scale(.5 .15)" stroke-width="2" d="${wave(Math.floor(w / 2) - 1, x)}"/></g>`;
  }
  draw(".timeline", "240 120", `${clips}<path d="M145 4v112" stroke="white"/><path d="M140 3h10l-5 6Z" fill="white"/>`);
}

signal();
meter();
timeline();
