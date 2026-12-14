/** The results log on the setup screen: every session so far, summarised, with export. */

import { summarise } from "../../lib/blind";
import { saveBlob } from "../../lib/save";
import { $ } from "../../lib/dom";
import { clearLog, loadLog, toCsv } from "../../lib/results-log";
import { scoreChart } from "./views";
import { ask } from "../../lib/ask";

export function showLog(): void {
  const sessions = loadLog();
  const ratings = sessions.flatMap((s) => s.ratings);
  const mixes = new Set(ratings.map((r) => r.mix)).size;
  $<HTMLButtonElement>("export").disabled = !sessions.length;
  $<HTMLButtonElement>("clear-log").disabled = !sessions.length;
  $("log-note").textContent = sessions.length
    ? `${sessions.length} session${sessions.length === 1 ? "" : "s"}, ${mixes} mix${mixes === 1 ? "" : "es"}, ${ratings.length} ratings. Kept in this browser only.`
    : "No sessions yet. Finished sessions are kept in this browser, across visits.";
  const box = $("log-table");
  box.replaceChildren();
  if (ratings.length)
    box.append(
      scoreChart(summarise(ratings), "Mean score per version over every rating in the log, with its 95% interval."),
    );
}

function download(): void {
  const name = `Lacquer listening log ${new Date().toISOString().slice(0, 10)}.csv`;
  saveBlob(new Blob([toCsv(loadLog())], { type: "text/csv" }), name);
}

export function initLog(): void {
  $("export").addEventListener("click", download);
  $("clear-log").addEventListener("click", async () => {
    const text = "Delete every session in the results log? Export it first if you want to keep it.";
    if (!(await ask({ text, yes: "Delete all", danger: true }))) return;
    clearLog();
    showLog();
  });
  showLog();
}
