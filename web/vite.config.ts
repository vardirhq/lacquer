import { defineConfig } from "vite";

// Relative base so the build works on GitHub Pages or any sub-path.
// ES-module workers, because the engine's glue code uses import.meta.url.
export default defineConfig({ base: "./", worker: { format: "es" } });
