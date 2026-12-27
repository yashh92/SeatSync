import { defineConfig } from "vite";
import tailwind from "@tailwindcss/vite";
const target = "http://127.0.0.1:" + (process.env.PORT || 3000);
export default defineConfig({
  plugins: [tailwind()],
  server: {
    proxy: {
      "/api": target,
      "/socket.io": { target: target, ws: true },
    },
  },
});
