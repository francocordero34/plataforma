import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// En desarrollo la web y la API comparten origen a través del proxy: la cookie de sesión
// (SameSite=Lax, HttpOnly) nunca queda expuesta a JavaScript.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: { "/api": { target: process.env.API_URL ?? "http://localhost:3000", changeOrigin: false } },
  },
  test: { environment: "jsdom", setupFiles: ["./test/preparar.ts"] },
});
