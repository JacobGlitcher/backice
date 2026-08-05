import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    // Proxying makes the API same-origin during development. That matters for auth later: the
    // refresh token is an httpOnly, SameSite=Strict cookie, and a strictly-same-site cookie is
    // not sent on a cross-origin request from :5173 to :4000. Behind the proxy the browser sees
    // a single origin. CORS is still configured server-side, because production is genuinely
    // cross-origin — this only removes the friction from local development.
    proxy: {
      '/api': { target: 'http://localhost:4000', changeOrigin: true },
      '/health': { target: 'http://localhost:4000', changeOrigin: true },
    },
  },
});
