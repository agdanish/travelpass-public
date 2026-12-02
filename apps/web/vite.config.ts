import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

export default defineConfig({
  plugins: [react(), tailwindcss()],
  // The three.js engine (Proof, How it works) is its own lazy chunk of about 520 kB; it only loads on those routes.
  build: { chunkSizeWarningLimit: 700 },
  server: { port: 3000, proxy: { "/api": "http://localhost:4000", "/a2a": "http://localhost:4000", "/health": "http://localhost:4000" } },
});
