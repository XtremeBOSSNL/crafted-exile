import { defineConfig } from 'vite';
import preact from '@preact/preset-vite';

// base './' so the build works on GitHub Pages sub-paths and as a static bundle anywhere
export default defineConfig({
  base: './',
  plugins: [preact()],
  build: { target: 'es2022', outDir: 'dist', sourcemap: false },
  worker: { format: 'es' },
});
