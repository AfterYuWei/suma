import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig, loadEnv } from 'vite'
import path from 'node:path'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '')
  const apiTarget = env.SUMA_DEV_API || 'http://127.0.0.1:8081'
  const demoMode = mode === 'demo'

  return {
    cacheDir: process.env.SUMA_VITE_CACHE_DIR || 'node_modules/.vite',
    plugins: [react(), tailwindcss()],
    define: {
      'import.meta.env.VITE_SUMA_DEMO_MODE': JSON.stringify(demoMode ? 'true' : 'false'),
    },
    resolve: {
      alias: {
        '@': path.resolve(import.meta.dirname, './src'),
      },
    },
    // Prebuild lazy chart dependencies so opening a chart never reloads the app.
    optimizeDeps: { include: ['echarts/core', 'echarts/charts', 'echarts/components', 'echarts/renderers'] },
    server: {
      host: true,
      allowedHosts: true,
      proxy: {
        // Vite's string shorthand rewrites Host to the API target, breaking
        // SUMA's origin checks when the browser uses the frontend port.
        '/api': { target: apiTarget, changeOrigin: false },
        '/ws': { target: apiTarget, changeOrigin: false, ws: true },
      },
    },
  }
})
