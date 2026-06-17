import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const GATEWAY = process.env.GATEWAY_URL ?? "http://localhost:8787";

export default defineConfig({
  // Served at site root in dev; under /dashboard/ in the combined Vercel build.
  base: process.env.DASHBOARD_BASE || "/",
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      // Proxy the gateway HTTP + SSE API (keeps the dashboard same-origin).
      "/api": { target: GATEWAY, changeOrigin: true },
    },
  },
});
