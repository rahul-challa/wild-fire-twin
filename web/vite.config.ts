import { defineConfig } from "vite";

export default defineConfig({
  base: "/wild-fire-twin/",
  build: { target: "es2022", chunkSizeWarningLimit: 1500 },
});
