// The Live Shop — Copyright (c) 2026 Serhii Merenkov / Technologies LLC
// Licensed under the OwnNet Source License 1.1 (source-available). See LICENSE.
// Commercial use requires a separate agreement: mer.sergei@gmail.com

// Second module-remote build — `stock`. Same mechanism as
// vite.returns-remote.config.ts (see TechDocs/POS_MODULE_REMOTE_POC.md):
// react / react-dom / react-router-dom / zustand / @pos/platform are left
// external; the host supplies them via an import map. Output:
// dist-remotes/stock/remote-entry.js
//
//   npx vite build --config vite.stock-remote.config.ts

import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { posAppVersion } from './scripts/pkg-version.mjs';
import { moduleCss } from './scripts/module-tailwind.mjs';

const dir = path.dirname(fileURLToPath(import.meta.url));

export default defineConfig({
  plugins: [react()],
  // `public/` is the tablet PWA's manifest and icons — the web host's, never a remote's.
  publicDir: false,
  // Components of the products module that stock screens render inline
  // (clothing L4/S1: the price-tag dialog on a posted receipt, the matrix
  // axes and the dialog shell in the receiving grid) — their classes must be
  // in this sheet too.
  css: moduleCss('stock', [
    './src/modules/products/components/PriceTagsDialog.tsx',
    './src/modules/products/components/LabelSettings.tsx',
    './src/modules/products/components/LabelPrinterSettings.tsx',
    './src/modules/products/components/MatrixAxes.tsx',
    './src/modules/products/components/Dialog.tsx',
  ]),
  define: {
    'process.env.NODE_ENV': '"production"',
    // This remote's own build version — see roadmap #6.
    __POS_APP_VERSION__: JSON.stringify(posAppVersion()),
  },
  resolve: {
    alias: {
      // Bundled locally rather than left external — see the matching comment
      // in vite.returns-remote.config.ts: `Nav` (re-exported from
      // `@pos/platform/ui`) reads the full module registry, so leaving the
      // whole barrel external would create a circular reference back into
      // this build. `stock` only actually uses `useDragScroll` from it, but
      // the alias always resolves to the same local file as the other
      // remote configs for consistency.
      '@pos/platform/ui': path.resolve(dir, 'src/platform/ui.ts'),
    },
  },
  build: {
    outDir: 'dist-remotes/stock',
    emptyOutDir: true,
    target: 'es2020',
    lib: {
      entry: path.resolve(dir, 'src/modules/stock/remote-entry.ts'),
      formats: ['es'],
      fileName: () => 'remote-entry.js',
    },
    rollupOptions: {
      // CSS from remote-styles.css lands at a deterministic path the signed
      // manifest + loader expect (roadmap #4).
      output: { assetFileNames: 'style.css' },
      external: [
        'react',
        'react-dom',
        'react-dom/client',
        'react/jsx-runtime',
        'react-router-dom',
        'zustand',
        '@pos/platform',
      ],
      // No `inlineDynamicImports`: left as normal async chunks so each stock
      // page is only fetched when its route actually renders — serve the
      // whole `dist-remotes/stock` directory, not just the one file.
    },
  },
});
