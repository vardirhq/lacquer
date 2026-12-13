import { defineConfig } from "vite";

// Relative base so the build works on GitHub Pages or any sub-path.
// ES-module workers, because the engine's glue code uses import.meta.url.
// One page per tool, and the home page that links them.
export default defineConfig({
  base: "./",
  worker: { format: "es" },
  build: {
    rollupOptions: {
      input: { home: "index.html", master: "master.html", analyze: "analyze.html", studio: "studio.html", listen: "listen.html", stems: "stems.html", level: "level.html", convert: "convert.html" },
    },
  },
});
