import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// In development the API runs on :3000 (services/api); the proxy keeps it same-origin like production (BRD 7.1 D6).
const api = { target: 'http://localhost:3000', changeOrigin: false };

export default defineConfig({
  plugins: [react()],
  server: { host: true, port: 5180, proxy: { '/api': api, '/healthz': api } },
});
