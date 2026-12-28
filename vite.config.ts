import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// Relative base so the static build works from any host or subpath (GitHub Pages, etc.).
// Routing uses the URL hash, so no server rewrite rules are needed.
export default defineConfig({
  base: "./",
  plugins: [react()],
  build: {
    outDir: "dist",
    sourcemap: false,
    rollupOptions: {
      // The two-frame example is a separate multi-page entry, so the Reporting UI package it uses
      // is only loaded by that example and not by the main demo bundle.
      input: {
        main: fileURLToPath(new URL("./index.html", import.meta.url)),
        twoFrameHost: fileURLToPath(new URL("./two-frame/index.html", import.meta.url)),
        twoFrameReporting: fileURLToPath(new URL("./two-frame/reporting.html", import.meta.url)),
        twoFrameAssistant: fileURLToPath(new URL("./two-frame/assistant.html", import.meta.url)),
      },
    },
  },
});
