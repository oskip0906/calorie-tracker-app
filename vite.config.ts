import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";

export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) } },
  build: {
    outDir: "public",
    // The page's CSP only allows fonts from this origin, never data: URLs.
    assetsInlineLimit: 0,
    rolldownOptions: { input: ["index.html", "privacy.html"] },
  },
  publicDir: "static",
});
