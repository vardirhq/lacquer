/**
 * Lacquer's pick for Balance: how loud the vocals, drums and bass sit against the whole song (BS.1770 loudness of
 * the part less that of the song, in LU), compared with where they sit in released music. A part outside the usual
 * range is moved back to its edge, by at most 2 dB; anything within it is left at 0 dB.
 *
 * The ranges are the 15th to 85th percentiles of each part's level on 144 professionally mixed songs (MUSDB18, 7 s
 * clips), measured on the six-stem model's own parts, as here, so its habit of reading parts a little low is built in.
 * Pro mixes vary by about 4 dB even for vocals, so this catches only clear outliers: on 25 songs with one part moved
 * by 4 dB it moved the right way in about half of them (scripts/balance/README.md).
 */

/** Usual level of each part against the whole song, in LU: [15th, 85th percentile], on the model's parts. */
export const RANGES: Record<string, [number, number]> = {
  vocals: [-7.4, -3.3],
  drums: [-12.5, -5.5],
  bass: [-13.3, -5.0],
};
/** Share of the distance outside the range that a pick moves back: all of it, to the range's edge. */
const SHARE = 1;
/** The most a pick moves a part, in dB. */
const MAX_DB = 2;
/** Picks are rounded to the sliders' step. */
const STEP_DB = 0.5;
/** A part further than this below its range is more likely missed by the model than buried: it is left alone. */
const MISSED_LU = 8;

export interface Pick {
  part: string;
  db: number;
  /** The part's level against the song, in LU. */
  level: number;
  range: [number, number];
}

/** The pick for one part at `level` LU against the song: 0 when it sits within its usual range. */
export function pickFor(part: string, level: number): Pick {
  const range = RANGES[part];
  let db = 0;
  if (range && Number.isFinite(level) && level > range[0] - MISSED_LU) {
    const outside = level < range[0] ? range[0] - level : level > range[1] ? range[1] - level : 0;
    const move = Math.sign(outside) * Math.min(MAX_DB, Math.abs(outside) * SHARE);
    db = Math.round(move / STEP_DB) * STEP_DB;
  }
  return { part, db: db || 0, level, range: range ?? [level, level] };
}
