import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

export default defineConfig({
  plugins: [react()],
  root: resolve("creator"),
  base: "./",
  build: { outDir: resolve("creator/dist"), emptyOutDir: true },
});
