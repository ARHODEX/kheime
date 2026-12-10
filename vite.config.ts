import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import { readFileSync } from 'fs';
import { defineConfig, loadEnv } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, '.', '');
  const pkg = JSON.parse(readFileSync(path.resolve(__dirname, 'package.json'), 'utf-8')) as { version?: string };
  const configuredHosts = (env.MONTIBOX_ALLOWED_HOSTS || process.env.MONTIBOX_ALLOWED_HOSTS || '')
    .split(',')
    .map((host) => host.trim())
    .filter(Boolean);

  return {
    base: '/',
    plugins: [
      react(),
      tailwindcss(),
      VitePWA({
        registerType: 'autoUpdate',
        workbox: {
          importScripts: ['/push-sw.js'],
          globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [/^\/api\//, /^\/admin/],
          runtimeCaching: [
            {
              urlPattern: /\/api\/(browse|music|playlists|suggestions)/,
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-api-cache',
                expiration: { maxEntries: 50, maxAgeSeconds: 300 },
              },
            },
            {
              urlPattern: /\/api\/stream/,
              handler: 'NetworkOnly',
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
          name: 'خیمه',
          short_name: 'خیمه',
          description: 'پلتفرم نوا و نوحه',
          theme_color: '#0f0f0f',
          background_color: '#0f0f0f',
          display: 'standalone',
          orientation: 'portrait',
          dir: 'rtl',
          lang: 'fa',
          start_url: '/',
          scope: '/',
          icons: [
            { src: '/pwa.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/pwa.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
          ],
        },
      }),
    ],
    define: {
      'process.env.GEMINI_API_KEY': JSON.stringify(env.GEMINI_API_KEY),
      'import.meta.env.VITE_APP_VERSION': JSON.stringify(pkg.version || '0.0.0'),
    },
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      hmr: process.env.DISABLE_HMR !== 'true',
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
