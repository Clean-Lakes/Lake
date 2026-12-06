import { fileURLToPath } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  root: fileURLToPath(new URL(".", import.meta.url)),
  plugins: [react()],
  resolve: {
    alias: { "@": fileURLToPath(new URL("./src", import.meta.url)) },
  },
  build: {
    rollupOptions: {
      input: {
        workbench: fileURLToPath(new URL("index.html", import.meta.url)),
        groupChat: fileURLToPath(new URL("group-chat.html", import.meta.url)),
      },
    },
  },
  server: {
    host: "localhost",
    port: 5173,
    strictPort: true,
    proxy: { "/api": { target: process.env.LAKE_DEV_BACKEND_URL || "http://127.0.0.1:4177", changeOrigin: true } },
  },
});
