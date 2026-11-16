import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import path from 'path';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@': path.resolve(import.meta.dirname, './src'),
    },
  },
  server: {
    proxy: {
      '/api': 'http://localhost:5600',
      '/auth': 'http://localhost:5600',
      '/images': 'http://localhost:5600',
      '/health': 'http://localhost:5600',
    },
  },
  build: {
    outDir: 'dist',
  },
});
