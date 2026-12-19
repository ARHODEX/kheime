import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as { version?: string };
  const configuredHosts = [
    ...(env.MONTIBOX_ALLOWED_HOSTS || process.env.MONTIBOX_ALLOWED_HOSTS || '').split(','),
    ...(env.NG_ALLOWED_HOSTS || process.env.NG_ALLOWED_HOSTS || '').split(','),
  ]
    .map((host) => host.trim())
    .filter(Boolean);

  return {
    base: '/',
    plugins: [
      ...(process.env.DISABLE_HMR === 'true'
        ? [
            {
              name: 'disable-hmr-client-ws',
              apply: 'serve' as const,
              transform(code: string, id: string) {
                if (id.includes('vite/dist/client/client.mjs')) {
                  return code.replace(
                    'const createWebSocketModuleRunnerTransport = (options) => {',
                    'const createWebSocketModuleRunnerTransport = (_options) => { return { async connect() {}, async disconnect() {}, send() {} };',
                  );
                }
              },
            },
          ]
        : []),
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        workbox: {
          clientsClaim: true,
          skipWaiting: true,
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 5 * 1024 * 1024,
          importScripts: ['/push-sw.js'],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/admin/,
            /^\/manager/,
            /^\/files/,
            /^\/login/,
            /^\/register/,
            /^\/sitemap.*\.xml$/i,
            /^\/robots\.txt$/i,
            /^\/lyrics\//i,
            /^\/ads\.txt$/i,
          ],
          runtimeCaching: [
            {
              // Never cache authenticated, personal, or mutating API responses in SW storage.
              urlPattern: /\/api\/(playlists|music|user|users|admin|manager|auth|analytics|notifications|offline|favorites|file-manager|download|upload|lyrics|reports)/,
              handler: 'NetworkOnly',
            },
            {
              urlPattern: /\/api\/stream/,
              handler: 'NetworkOnly',
            },
            {
              // Public read-only catalog discovery shell only.
              urlPattern: /\/api\/browse\/init/,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-public-browse',
                expiration: { maxEntries: 10, maxAgeSeconds: 180 },
              },
            },
            {
              // StaleWhileRevalidate (not CacheFirst): covers are mutable — a re-uploaded
              // playlist/track cover is written to the same path, and CacheFirst served the
              // stale image for a full day. SWR shows the cached copy instantly but
              // revalidates in the background so the new cover appears on the next view.
              urlPattern: /\/api\/cover/,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-covers',
                expiration: { maxEntries: 300, maxAgeSeconds: 86400 },
              },
            },
            {
              urlPattern: /\/lyrics\//,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-lyrics',
                expiration: { maxEntries: 500, maxAgeSeconds: 3600 },
              },
            },
          ],
        },
        devOptions: {
          enabled: true,
        },
        manifest: {
          id: '/',
          name: 'خیمه',
          short_name: 'خیمه',
          description: 'آرشیو جامع نوحه، مداحی، مناجات و متن نواها',
          theme_color: '#0b0f0f',
          background_color: '#0b0f0f',
          display: 'standalone',
          orientation: 'portrait',
          dir: 'rtl',
          lang: 'fa',
          start_url: '/',
          scope: '/',
          icons: [
            { src: '/pwa.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/pwa.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/pwa-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
        },
      }),
    ],
    define: {
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version || '0.0.0'),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
      ws: process.env.DISABLE_HMR === 'true' ? (false as const) : undefined,
      allowedHosts: [
        ...new Set([
          'montibox.ir',
          'localhost',
          '127.0.0.1',
          ...configuredHosts,
        ]),
      ],
    },
    optimizeDeps: {
      include: ['react', 'react-dom', 'react-router-dom', 'zustand', 'axios'],
      exclude: [
        '@vite/client',
        '@tailwindcss/vite',
        '@tailwindcss/oxide',
        '@tailwindcss/oxide-darwin-arm64',
        'fsevents',
      ],
      esbuildOptions: {
        target: 'es2020',
      },
    },
    ssr: {
      external: ['@tailwindcss/oxide', '@tailwindcss/oxide-darwin-arm64', 'fsevents'],
    },
    esbuild: {
      target: 'es2020',
      charset: 'utf8',
    },
    build: {
      target: 'es2020',
      sourcemap: false,
      cssCodeSplit: true,
      assetsInlineLimit: 2048,
      chunkSizeWarningLimit: 1800,
      rollupOptions: {
        output: {
          manualChunks: {
            react: ['react', 'react-dom', 'react-router-dom'],
            charts: ['recharts'],
            motion: ['motion'],
            vendor: ['axios', 'zustand', 'lucide-react', 'sonner', 'nprogress'],
          },
        },
      },
    },
  };
});
