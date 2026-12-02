import vue from '@vitejs/plugin-vue'
import { defineConfig, loadEnv } from 'vite'

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '')
  const proxy = {
    '/ws': {
      target: `ws://127.0.0.1:${process.env.PORT || env.PORT || 8787}`,
      ws: true,
    },
    '/api/': {
      target: `http://127.0.0.1:${process.env.BACKEND_PORT || env.BACKEND_PORT || 3000}`,
    },
  }

  return {
    base: './',
    plugins: [vue()],
    server: { proxy },
    preview: { proxy },
  }
})
