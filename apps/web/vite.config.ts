import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const daemon = `http://127.0.0.1:${process.env.REATOR_LLM_LOCAL_PORT ?? process.env.LLM_LOCAL_PORT ?? 4317}`;

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // changeOrigin: the Daemon only accepts Host 127.0.0.1/localhost:<its port>.
    proxy: { "/api": { target: daemon, changeOrigin: true } },
  },
});
