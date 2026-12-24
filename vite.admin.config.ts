import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, 'web-admin');

export default defineConfig(({ mode }) => {
  const { VITE_SUPABASE_URL } = loadEnv(mode, root);
  return {
    root,
    base: './',
    plugins: [react(), tailwindcss()],
    build: {
      outDir: path.resolve(import.meta.dirname, 'web-admin-dist'),
      assetsDir: 'admin-site/assets',
      emptyOutDir: true,
    },
    server: {
      port: 5174,
      proxy: VITE_SUPABASE_URL ? {
        '^/functions/v1/admin-api$': {
          target: VITE_SUPABASE_URL,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReq', (request) => request.removeHeader('origin'));
          },
        },
      } : undefined,
    },
  };
});
