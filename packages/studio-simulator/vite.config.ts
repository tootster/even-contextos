import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5175,
    host: '0.0.0.0',
    strictPort: true,
    allowedHosts: true,
  },
  optimizeDeps: {
    include: ['@contextos/core', '@contextos/evals'],
  },
  build: {
    target: 'es2022',
    sourcemap: true,
  },
});
