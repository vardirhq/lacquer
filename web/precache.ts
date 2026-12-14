// A Vite build step for offline use: after the build, lists the files in the output folder and writes them into the
// service worker (dist/coi-sw.js), with a version that changes whenever one of them does. The browser installs a
// changed worker on the next visit, which is how an installed app picks up a new release.
import { createHash } from "node:crypto";
import { readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import type { Plugin } from "vite";

const WORKER = "coi-sw.js";
/** Files bigger than this are kept on first use rather than downloaded up front (ONNX Runtime's 28 MB is one). */
const MAX_PRECACHE_BYTES = 8 * 1024 * 1024;
/** The stems models are big and kept by the Stems page in its own cache, so the worker leaves them alone. */
const isModel = (path: string) => path.startsWith("stems/") && path.endsWith(".onnx");
/** Samples are fetched when an instrument is first used; woff files are fallbacks no current browser needs. */
const isLazy = (path: string) => path.startsWith("instruments/") || path.startsWith("stems/") || path.endsWith(".woff");
const PLACEHOLDER = /const BUILD = \{[^\n]*\};/;

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) yield* walk(path);
    else yield path;
  }
}

export function precache(): Plugin {
  let outDir = "dist";
  return {
    name: "lacquer-precache",
    apply: "build",
    configResolved: (config) => void (outDir = config.build.outDir),
    closeBundle() {
      const files = [...walk(outDir)].map((p) => relative(outDir, p).split("\\").join("/")).toSorted();
      const assets = files.filter((f) => f !== WORKER && !isModel(f));
      const up = assets.filter((f) => !isLazy(f) && statSync(join(outDir, f)).size <= MAX_PRECACHE_BYTES);
      const hash = createHash("sha256");
      for (const f of assets) hash.update(f).update(isLazy(f) ? "" : readFileSync(join(outDir, f)));
      const build = { version: hash.digest("hex").slice(0, 12), precache: up, assets };
      const worker = join(outDir, WORKER);
      const source = readFileSync(worker, "utf8");
      if (!PLACEHOLDER.test(source)) throw new Error(`${WORKER} has no BUILD line to fill in`);
      writeFileSync(worker, source.replace(PLACEHOLDER, `const BUILD = ${JSON.stringify(build)};`));
    },
  };
}
