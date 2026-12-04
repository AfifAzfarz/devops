import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  server: {
    host: '0.0.0.0',
    port: 5173,
    allowedHosts: true as unknown as string[],
    watch: {
      usePolling: true,
      interval: 1000,
    },
    proxy: {
      '/api': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:8080',
        changeOrigin: true,
      },
      // The notification socket connects to `window.location.origin` when no
      // VITE_SOCKET_URL is baked in. Without this entry the dev server answers
      // the handshake with index.html and live notifications — bell, popup and
      // chime — silently stop arriving.
      '/socket.io': {
        target: process.env.VITE_PROXY_TARGET || 'http://localhost:8080',
        ws: true,
        changeOrigin: true,
      },
    },
  },
});
