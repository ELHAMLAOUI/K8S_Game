import react from '@vitejs/plugin-react'
import { VitePWA } from 'vite-plugin-pwa'
import { viteSingleFile } from 'vite-plugin-singlefile'
import { defineConfig } from 'vitest/config'

// « build » : site installable et utilisable hors ligne. « build:page » : un seul fichier HTML.
export default defineConfig(({ mode }) => ({
  base: './',
  build: mode === 'page' ? { outDir: 'dist-page' } : {},
  plugins: [
    react(),
    mode === 'page' ? viteSingleFile() : VitePWA({
      registerType: 'autoUpdate',
      injectRegister: 'script-defer',
      includeAssets: ['icon.svg'],
      // La bibliothèque 3D ne se télécharge qu'à la première visite du port ; elle reste ensuite disponible hors ligne.
      workbox: {
        skipWaiting: true, clientsClaim: true, // sans cela, une nouvelle version attend la fermeture de tous les onglets (voir src/maj.ts)
        globPatterns: ['**/*.{js,css,html,svg,woff2}'], globIgnores: ['**/port3d-*.js'],
        runtimeCaching: [{ urlPattern: /\/port3d-[^/]+\.js$/, handler: 'CacheFirst', options: { cacheName: 'port3d', expiration: { maxEntries: 2 } } }],
      },
      manifest: {
        name: 'Astreinte', short_name: 'Astreinte', lang: 'fr', description: 'Comprendre Kubernetes avec kubectl, en jouant.',
        display: 'standalone', background_color: '#ffd45e', theme_color: '#ffd45e', start_url: './',
        icons: [{ src: 'icon.svg', sizes: 'any', type: 'image/svg+xml', purpose: 'any' }],
      },
    }),
  ],
  test: {
    include: ['tests/{unit,property,component,perf}/**/*.test.{ts,tsx}'],
    setupFiles: ['tests/setup.ts'],
    coverage: { provider: 'v8', include: ['src/**'], exclude: ['src/main.tsx', 'src/engine/types.ts', 'src/ui/port3d.ts' /* WebGL : testé dans de vrais navigateurs */], reporter: ['text', 'html'], thresholds: { lines: 90, functions: 90, branches: 85 } },
  },
}))
