/** The results screen: names revealed, scores summarised, the session saved to the log. */

import { letter, summarise } from "../../lib/blind";
import { $ } from "../../lib/dom";
import { num } from "../../lib/format";
import { type Rating, saveSession } from "../../lib/results-log";
import { test } from "../../listen-state";
import { showLog } from "./log";
import { scoreChart, show, table } from "./views";

/** Every score from this session, in the order the trials were played. */
function ratings(): Rating[] {
  return test.trials.flatMap((t) =>
    (t.stimuli ?? []).map((s) => ({
      mix: t.mix,
      version: s.version,
      score: s.score ?? 0,
      lufs: s.lufs,
      gainDb: s.gainDb,
      offsetMs: Math.round(s.offset * 1000),
    })),
  );
}

export function showDone(): void {
  const rs = ratings();
  saveSession({ date: new Date().toISOString(), ratings: rs });
  const summary = summarise(rs);
  const n = test.trials.length;
  const best = summary[0];
  $("done-lede").textContent =
    `${n} trial${n === 1 ? "" : "s"} rated. Highest on average: ${best.version}, at ${num(best.mean, 0)} out of 100. ` +
    "The session is saved to the results log.";
  $("done-summary").replaceChildren(
    scoreChart(
      summary,
      "Mean score per version in this session, with its 95% interval when it was rated more than once.",
    ),
  );
  const rows = test.trials.flatMap((t) =>
    (t.stimuli ?? []).map((s, i) => [
      t.mix,
      letter(i),
      s.version,
      s.score ?? "–",
      `${num(s.lufs)} LUFS`,
      s.gainDb < -0.05 ? `${num(s.gainDb)} dB` : "–",
      s.offset ? `${Math.round(s.offset * 1000)} ms` : "–",
    ]),
  );
  $("done-trials").replaceChildren(
    table(["Mix", "Heard as", "Version", "Score", "Loudness", "Turned down", "Lined up by"], rows),
  );
  show("done");
}

export function initDone(onAgain: () => void): void {
  $("again").addEventListener("click", () => {
    test.trials = [];
    showLog();
    onAgain();
  });
}
