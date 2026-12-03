import react from "@vitejs/plugin-react"
import { defineConfig } from "vite"

export default defineConfig({
  root: "src/web",
  plugins: [react()],
  build: { outDir: "../../dist/web", emptyOutDir: true },
  server: {
    host: "127.0.0.1",
    port: 5173,
    // changeOrigin stays off so Host and Origin keep matching on the API side.
    proxy: { "/api": { target: "http://127.0.0.1:4317", changeOrigin: false } }
  }
})
