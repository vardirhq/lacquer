/** "What it did": one plain-language line per step, in chain order. */

import { AUTO_TARGET, CHARACTERS, type Report, type Settings } from "../engine/protocol";
import { $ } from "../lib/dom";
import { lower, num } from "../lib/format";
import { app, GLUE, STYLE_NAMES } from "../state";
import { formatDb, formatHz } from "./chart";

/** True when no EQ ran, or it changed nothing that matters. */
export const eqIsFlat = (r: Report) => !r.eqMid.length || r.eqMid.every((v) => Math.abs(v) < 0.05);

/** Frequency ranges of consecutive band indices, e.g. "from 200 Hz to 315 Hz and from 4 kHz to 16 kHz". */
function ranges(r: Report, bands: number[]): string {
  const runs: number[][] = [];
  for (const b of bands) {
    const last = runs.at(-1);
    if (last && b === last[last.length - 1] + 1) last.push(b);
    else runs.push([b]);
  }
  const text = runs.map((run) => {
    const lo = formatHz(r.bandCenters[run[0]]);
    const hi = formatHz(r.bandCenters[run[run.length - 1]]);
    return lo === hi ? `around ${lo}` : `from ${lo} to ${hi}`;
  });
  return text.join(" and ");
}

/** The biggest boost and cut of the EQ, each naming the bands within 0.5 dB of it; empty when nothing moved 0.5 dB. */
function eqExtremes(r: Report): string[] {
  const v = r.eqMid;
  const near = (keep: (x: number) => boolean) => v.map((x, i) => (keep(x) ? i : -1)).filter((i) => i >= 0);
  const max = Math.max(...v);
  const min = Math.min(...v);
  const parts: string[] = [];
  if (max >= 0.5)
    parts.push(
      `up to ${formatDb(max)} ${ranges(
        r,
        near((x) => x >= max - 0.5),
      )}`,
    );
  if (min <= -0.5)
    parts.push(
      `up to ${formatDb(min)} ${ranges(
        r,
        near((x) => x <= min + 0.5),
      )}`,
    );
  return parts;
}

function autoToneLine(r: Report, s: Settings): string {
  const style = lower(STYLE_NAMES[s.style]);
  const parts = eqExtremes(r);
  if (eqIsFlat(r) || !parts.length)
    return `Static EQ stayed flat. The mix already sits close to released ${style} music.`;
  return `Moved the tonal balance part of the way toward released ${style} music: ${parts.join(", and ")}.`;
}

function referenceLine(r: Report): string {
  const name = `“${app.reference?.name ?? "the reference"}”`;
  const parts = eqExtremes(r);
  if (!parts.length)
    return `Your mix's tone was already close to ${name}, so the EQ changed less than 0.5 dB anywhere.`;
  return `Moved the tonal balance toward ${name}: ${parts.join(", and ")}.`;
}

function toneLine(r: Report, s: Settings): string {
  if (s.tone === 0) return "Static EQ off.";
  return s.tone === 1 ? autoToneLine(r, s) : referenceLine(r);
}

function bassLine(r: Report): string {
  if (!r.bassCrossoverHz) return "Bass stereo width left as mixed.";
  const hz = `${r.bassCrossoverHz} Hz`;
  const w = r.bassWidthBeforeDb;
  if (w < -40) return `The bass below ${hz} was already mono, so nothing changed there.`;
  const before =
    w > 0.5
      ? `its stereo part was ${num(w, 0)} dB louder than its centre`
      : w >= -0.5
        ? "its stereo part was as loud as its centre"
        : `its stereo part sat ${num(Math.abs(w), 0)} dB below its centre`;
  return `Made everything below ${hz} mono. Before, ${before}.`;
}

function widthLine(r: Report): string | undefined {
  const w = r.width;
  if (!w) return undefined;
  if (w.beforeDb < -40) return "The mix is mono, so there was no stereo image to widen.";
  const b = w.beforeDb;
  const sides = b > 0.5 ? `${num(b)} dB louder than` : b >= -0.5 ? "as loud as" : `only ${num(-b)} dB below`;
  if (w.appliedDb < 0.05)
    return `The mix was already wide (above 300 Hz its sides were ${sides} the centre), so Lacquer left the width as is.`;
  const capped = w.afterDb > -3.05 ? ", as far as it goes while keeping the centre solid" : "";
  return `Widened the stereo image above 300 Hz: the sides came up ${num(w.appliedDb)} dB${capped}. Mono playback is unchanged.`;
}

const BAND_NAMES = ["lows (below 150 Hz)", "mids", "highs (above 4 kHz)"];

function multibandLine(r: Report, s: Settings): string {
  if (!s.multiband) return "No multiband compression.";
  const worked = r.multibandMaxDb.map((db, i) => ({ db, name: BAND_NAMES[i] })).filter((b) => b.db >= 0.1);
  if (!worked.length) return "Multiband compression found no band that jumped out.";
  const parts = worked.map((b) => `up to ${num(b.db)} dB in the ${b.name}`);
  return `Tamed the loudest moments band by band: ${parts.join(", ")}.`;
}

function glueLine(r: Report, s: Settings): string {
  const { name } = GLUE[s.glue];
  const ratio = `${+r.glueRatio.toFixed(1)}:1`;
  if (s.glue === 0) return "No glue compression.";
  if (r.glueMaxDb < 0.1) return `Glue compression (${name}, ${ratio}) found nothing to even out.`;
  return `Glued the mix with ${name} compression (${ratio}): about ${num(r.glueAverageDb)} dB on average, and up to ${num(r.glueMaxDb)} dB on the loudest passages.`;
}

function levelLines(r: Report, s: Settings): string[] {
  const lines = [
    s.target === AUTO_TARGET
      ? `Auto loudness settled at ${num(r.output.integratedLufs)} LUFS with peak protection.`
      : `${r.gainDb >= 0 ? "Raised" : "Lowered"} the level by ${num(Math.abs(r.gainDb))} dB to reach ${num(s.target, 0)} LUFS.`,
    r.maxGainReductionDb > 0.05
      ? `Held every peak, including those between samples, at or under ${num(s.ceiling)} dBTP. The loudest hits were turned down by up to ${num(r.maxGainReductionDb)} dB.`
      : `Peaks stayed under ${num(s.ceiling)} dBTP without any limiting.`,
  ];
  if (s.target !== AUTO_TARGET && Math.abs(r.output.integratedLufs - s.target) > 0.3) {
    lines.push(
      `Reached ${num(r.output.integratedLufs)} LUFS rather than ${num(s.target, 0)}, to keep peaks under the ceiling.`,
    );
  }
  return lines;
}

/** A line on intensity when it isn't 100%. At 0% the EQ and compressors didn't run. */
function intensityLine(s: Settings): string[] {
  const pct = `${Math.round(s.intensity * 100)}%`;
  if (s.intensity === 1) return [];
  if (s.intensity === 0) return ["At 0% intensity, EQ, saturation and compression stayed off."];
  const harder = s.intensity > 1 ? "harder than usual, " : "";
  return [`Intensity at ${pct}: the EQ and compression worked ${harder}at ${pct} of their usual strength.`];
}

/** What the master did, one line per step in chain order. Studio shows these too. */
export function summaryLines(r: Report, s: Settings): string[] {
  const stereo = [bassLine(r), widthLine(r)].filter((t) => t !== undefined);
  const shaping = s.intensity === 0 ? stereo : [toneLine(r, s), ...stereo];
  if (s.intensity > 0) {
    if (s.dynamicEq)
      shaping.push(
        Math.max(r.dynamicMidDb, r.dynamicSideDb) < 0.05
          ? "Dynamic EQ found no significant buildup."
          : `Dynamic EQ eased low-mid or upper-mid peaks by up to ${num(r.dynamicMidDb)} dB in the center and ${num(r.dynamicSideDb)} dB on the sides.`,
      );
    shaping.push(multibandLine(r, s), glueLine(r, s));
    if (s.saturation) shaping.push("Added subtle harmonic saturation before limiting.");
  }
  return [`${CHARACTERS[s.character]} character.`, ...intensityLine(s), ...shaping, ...levelLines(r, s)];
}

/** Shows what the master did, led by `lead` (what Balance changed first), if any. */
export function showSummary(r: Report, s: Settings, lead?: string): void {
  const lines = [...(lead ? [lead] : []), ...summaryLines(r, s)];
  $("summary").replaceChildren(
    ...lines.map((t, i) => {
      const li = document.createElement("li");
      li.textContent = t;
      li.style.setProperty("--i", String(i));
      return li;
    }),
  );
}
