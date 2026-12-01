import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';

// Builds a self-contained demo (fake in-browser server, React from a CDN) as one IIFE + CSS.
const shim = (p: string) => fileURLToPath(new URL(`./src/demo/shims/${p}`, import.meta.url));
export default defineConfig({
  resolve: {
    alias: [
      { find: /^react\/jsx-runtime$/, replacement: shim('jsx-runtime.ts') },
      { find: /^react-dom\/client$/, replacement: shim('react-dom-client.ts') },
      { find: /^react$/, replacement: shim('react.ts') },
    ],
  },
  esbuild: { jsx: 'automatic' },
  build: {
    outDir: 'dist-demo',
    emptyOutDir: true,
    cssCodeSplit: false,
    lib: { entry: 'src/demo/main.tsx', formats: ['iife'], name: 'ChurchDashboardDemo', fileName: () => 'demo.js' },
    rollupOptions: { output: { assetFileNames: 'demo.[ext]' } },
  },
});
