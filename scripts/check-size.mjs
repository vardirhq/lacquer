// Fails if a source file is longer than the project allows (see docs/CODE_STYLE.md).
// Rust files are counted up to their `#[cfg(test)]` module: tests don't count.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname, join, relative } from "node:path";

const root = new URL("..", import.meta.url).pathname;
const LIMITS = { ".rs": 300, ".ts": 300, ".css": 300, ".html": 400 };
const DIRS = ["engine/src", "engine/examples", "web/src", "web/index.html", "web/master.html", "web/analyze.html", "web/studio.html", "web/listen.html", "web/stems.html"];
const SKIP = ["web/src/wasm"];

function* files(path) {
  if (SKIP.some((s) => path.startsWith(join(root, s)))) return;
  if (statSync(path).isDirectory()) for (const name of readdirSync(path)) yield* files(join(path, name));
  else if (extname(path) in LIMITS) yield path;
}

function countLines(path) {
  const lines = readFileSync(path, "utf8").split("\n");
  if (lines.at(-1) === "") lines.pop();
  if (extname(path) !== ".rs") return lines.length;
  const tests = lines.findIndex((l) => l.trim() === "#[cfg(test)]");
  return tests < 0 ? lines.length : tests;
}

let failed = false;
for (const dir of DIRS) {
  for (const path of files(join(root, dir))) {
    const n = countLines(path);
    const max = LIMITS[extname(path)];
    if (n > max) {
      console.error(`${relative(root, path)}: ${n} lines (max ${max})`);
      failed = true;
    }
  }
}
if (failed) process.exit(1);
console.log("File sizes OK.");
