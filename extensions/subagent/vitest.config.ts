import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

// Pi's runtime package is not installed here; resolve it from the live Pi release.
export default defineConfig({
  test: { pool: "forks" },
  resolve: {
    alias: {
      "@earendil-works/pi-coding-agent": fileURLToPath(
        new URL(
          "../../install/releases/1.10.0/node_modules/@earendil-works/pi-coding-agent/dist/index.js",
          import.meta.url,
        ),
      ),
    },
  },
});
