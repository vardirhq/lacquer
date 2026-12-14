import { defineConfig } from "vite";
import { precache } from "./precache";

// Relative base so the build works on GitHub Pages or any sub-path.
// ES-module workers, because the engine's glue code uses import.meta.url.
// One page per tool, and the home page that links them.
// precache() lists the built files in the service worker, for offline use.
export default defineConfig({
  base: "./",
  worker: { format: "es" },
  plugins: [precache()],
  build: {
    rollupOptions: {
      input: { home: "index.html", master: "master.html", analyze: "analyze.html", studio: "studio.html", listen: "listen.html", stems: "stems.html", level: "level.html", convert: "convert.html" },
    },
  },
});
