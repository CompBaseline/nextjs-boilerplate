import path from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  define: {
    __VRT_COMPARE_FOLDER__: JSON.stringify(
      path.basename(path.resolve(import.meta.dirname, "../..")),
    ),
  },
  html: { cspNonce: "__VRT_COMPARE_STYLE_NONCE__" },
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("../../src", import.meta.url)),
    },
  },
});
