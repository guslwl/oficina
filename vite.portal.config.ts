// @ts-expect-error type error without @types/node package
import { fileURLToPath } from "node:url";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

function renamePortalHtmlPlugin(): Plugin {
  return {
    name: "rename-portal-html",
    enforce: "post",
    generateBundle(_options, bundle) {
      const portalAsset = bundle["portal.html"];
      if (portalAsset?.type !== "asset") {
        return;
      }
      this.emitFile({
        type: "asset",
        fileName: "index.html",
        source: portalAsset.source,
      });
      delete bundle["portal.html"];
    },
  };
}

const portalHtmlEntry = fileURLToPath(new URL("./portal.html", import.meta.url));

export default defineConfig({
  plugins: [react(), tailwindcss(), renamePortalHtmlPlugin()],
  publicDir: "src/portal/public",
  build: {
    outDir: "src-tauri/portal-dist",
    emptyOutDir: true,
    rollupOptions: {
      input: portalHtmlEntry,
    },
  },
  server: {
    port: 1422,
    strictPort: true,
    proxy: {
      "/api": "http://127.0.0.1:47822",
    },
  },
});
