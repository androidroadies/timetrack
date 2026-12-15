import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import path from 'node:path';

export default defineConfig({
  root: path.resolve(import.meta.dirname, 'web-admin'),
  base: './',
  plugins: [react()],
  build: { outDir: path.resolve(import.meta.dirname, 'web-admin-dist'), emptyOutDir: true },
  server: { port: 5174 },
});
