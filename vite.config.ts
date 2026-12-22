import { defineConfig } from "vite";

export default defineConfig({
  build: {
    outDir: "public",
    rolldownOptions: { input: ["index.html", "privacy.html"] },
  },
  publicDir: "static",
});
