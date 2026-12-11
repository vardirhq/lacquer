/** Draws the EQ's curve: its gain from 20 Hz to 20 kHz, on a log scale, with grid lines. */

import { eqResponse } from "../../studio/fx";
import type { Eq } from "../../studio/fx-model";

const LOW_HZ = 20;
const HIGH_HZ = 20000;
/** The curve's range, ± this many dB. */
const RANGE_DB = 18;
const POINTS = 240;
const GRID_HZ = [50, 100, 200, 500, 1000, 2000, 5000, 10000];
const CURVE = "#f2b544";
const GRID = "rgba(255, 255, 255, 0.07)";
const ZERO = "rgba(255, 255, 255, 0.2)";

const freqs = new Float32Array(POINTS).map((_, i) => LOW_HZ * (HIGH_HZ / LOW_HZ) ** (i / (POINTS - 1)));
const xOf = (hz: number, w: number) => (Math.log(hz / LOW_HZ) / Math.log(HIGH_HZ / LOW_HZ)) * w;

export function drawEqCurve(canvas: HTMLCanvasElement, eq: Eq): void {
  const scale = Math.min(window.devicePixelRatio || 1, 2);
  const w = (canvas.width = Math.round(canvas.clientWidth * scale) || 600);
  const h = (canvas.height = Math.round(canvas.clientHeight * scale) || 240);
  const yOf = (db: number) => h / 2 - (db / RANGE_DB) * (h / 2);
  const g = canvas.getContext("2d")!;
  g.lineWidth = Math.max(1, scale);
  g.strokeStyle = GRID;
  for (const hz of GRID_HZ) g.strokeRect(Math.round(xOf(hz, w)), -1, 0, h + 2);
  for (const db of [-12, -6, 6, 12]) g.strokeRect(-1, Math.round(yOf(db)), w + 2, 0);
  g.strokeStyle = ZERO;
  g.strokeRect(-1, Math.round(yOf(0)), w + 2, 0);
  const db = eqResponse(eq, freqs);
  g.beginPath();
  for (let i = 0; i < POINTS; i++) {
    const y = yOf(Math.max(-RANGE_DB, Math.min(RANGE_DB, db[i])));
    if (i === 0) g.moveTo(0, y);
    else g.lineTo(xOf(freqs[i], w), y);
  }
  g.strokeStyle = CURVE;
  g.lineWidth = 2 * scale;
  g.stroke();
  g.lineTo(w, h / 2);
  g.lineTo(0, h / 2);
  g.fillStyle = "rgba(242, 181, 68, 0.12)";
  g.fill();
}
