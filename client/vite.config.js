import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  return {
    plugins: [react(), tailwindcss()],
    server: {
      port: 5173,
      strictPort: true,
      proxy: {
        '/api/v1': {
          target: env.MARKETPULSE_API_PROXY_TARGET || 'http://localhost:5000',
          changeOrigin: false,
        },
        '/socket.io': {
          target: env.MARKETPULSE_API_PROXY_TARGET || 'http://localhost:5000',
          changeOrigin: false,
          ws: true,
        },
      },
    },
  };
});
