import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      // Prompt mode prevents silent mid-attendance reloads that could interrupt active work
      registerType: 'prompt',
      includeAssets: [
        'icon.svg',
        'icon-192.png',
        'icon-512.png',
        'icon-maskable-512.png',
        'pdf.worker.min.mjs',
        'tesseract/**/*',
      ],
      manifest: {
        id: '/',
        name: 'RollCall',
        short_name: 'RollCall',
        description:
          'Fast, private, offline-first class attendance with roster import, on-device OCR, and absentee PDF export.',
        theme_color: '#1a110f',
        background_color: '#1a110f',
        display: 'standalone',
        orientation: 'portrait-primary',
        start_url: '/',
        scope: '/',
        categories: ['education', 'productivity'],
        icons: [
          {
            src: '/icon.svg',
            sizes: 'any',
            type: 'image/svg+xml',
            purpose: 'any',
          },
          {
            src: '/icon-192.png',
            sizes: '192x192',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'any',
          },
          {
            src: '/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,ico,mjs,wasm,gz}'],
        maximumFileSizeToCacheInBytes: 25 * 1024 * 1024, // Precaches local OCR WASM + eng.traineddata.gz offline
        navigateFallback: '/index.html',
        cleanupOutdatedCaches: true,
        clientsClaim: false,
        skipWaiting: false,
      },
    }),
  ],
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom')) {
            return 'react-vendor';
          }
          if (id.includes('node_modules/lucide-react')) {
            return 'icons';
          }
          if (id.includes('node_modules/xlsx')) {
            return 'excel-parser';
          }
          if (id.includes('node_modules/mammoth') || id.includes('node_modules/jszip')) {
            return 'docx-parser';
          }
          if (id.includes('node_modules/docx')) {
            return 'docx-export';
          }
        },
      },
    },
  },
  test: {
    environment: 'happy-dom',
    globals: true,
    setupFiles: ['./tests/setup.ts'],
  },
});
