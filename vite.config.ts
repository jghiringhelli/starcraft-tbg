import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

// UI lives under src/ui and imports the pure engine from src/engine.
// The engine never imports UI or Vite — see docs/spec/core-model.md §Boundaries.
export default defineConfig({
  root: '.',
  // GitHub Pages serves the build under /<repo>/ — `BASE_PATH=/starcraft-tbg/ npm run build`.
  base: process.env.BASE_PATH ?? '/',
  plugins: [react()],
  build: { outDir: 'dist' },
  server: { port: 5173 },
});
