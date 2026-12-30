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
        registerType: 'prompt',
        includeManifestIcons: false,
        workbox: {
          cleanupOutdatedCaches: true,
          maximumFileSizeToCacheInBytes: 3 * 1024 * 1024,
          importScripts: ['/push-sw.js'],
          globPatterns: [
            '**/*.{js,css,html,ico,svg,woff2}',
            'pwa-192.png',
            'pwa-512.png',
            'pwa-maskable-192.png',
            'pwa-maskable-512.png',
            'apple-touch-icon.png',
            'khime.png',
            'push-sw.js',
          ],
          globIgnores: [
            '**/.well-known/**',
            '**/google*.html',
            '**/lyrics/**',
            '**/playlist-default.png',
            '**/pwa.png',
            '**/logo.png',
            '**/playlist.png',
            '**/favicon.png',
            '**/assets/AdminPanel-*.js',
            '**/assets/charts-*.js',
            '**/assets/ManagerPanel-*.js',
            '**/assets/ManagerLogin-*.js',
            '**/assets/FileManager-*.js',
            '**/assets/FileManager-*.css',
            '**/assets/managerApi-*.js',
          ],
          navigateFallback: 'index.html',
          navigateFallbackDenylist: [
            /^\/api\//,
            /^\/socket\.io\//,
            /^\/admin/,
            /^\/manager/,
            /^\/files/,
            /^\/eitaa/,
            /^\/login/,
            /^\/register/,
            /^\/auth\//,
            /^\/logout/,
            /^\/sitemap.*\.xml$/i,
            /^\/robots\.txt$/i,
            /^\/lyrics\//i,
            /^\/ads\.txt$/i,
            /^\/google[a-f0-9]+\.html$/i,
            /^\/\.well-known\//i,
          ],
          runtimeCaching: [
            {
              // App Links / Universal Links must always bypass SW cache.
              urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/.well-known/'),
              handler: 'NetworkOnly',
            },
            {
              // Realtime socket transport must always bypass SW cache.
              urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/socket.io/'),
              handler: 'NetworkOnly',
            },
            {
              // Audio/video streaming endpoints MUST remain NetworkOnly so HTTP Range / 206 Partial Content
              // seeking, byte offsets, and browser media buffering work reliably.
              urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/api/stream'),
              handler: 'NetworkOnly',
            },
            {
              // Direct media file extensions stay NetworkOnly to preserve Range requests and protect storage quota.
              urlPattern: ({ url }: { url: URL }) => /\.(?:mp3|m4a|aac|ogg|wav|flac|mp4|webm)$/i.test(url.pathname),
              handler: 'NetworkOnly',
            },
            {
              // Explicit allowlist: public read-only catalog discovery shell only.
              urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
                sameOrigin && url.pathname === '/api/browse/init',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-public-browse',
                cacheableResponse: { statuses: [200] },
                expiration: { maxEntries: 10, maxAgeSeconds: 180, purgeOnQuotaError: true },
              },
            },
            {
              // Explicit allowlist: public mutable covers (SWR ensures re-uploaded covers refresh cleanly).
              urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
                sameOrigin && url.pathname === '/api/cover',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-covers',
                cacheableResponse: { statuses: [200] },
                expiration: { maxEntries: 250, maxAgeSeconds: 86400, purgeOnQuotaError: true },
              },
            },
            {
              // DEFAULT-DENY: Every other /api/* request (auth, user, admin, manager, telpat, jam,
              // namayeh, notifications, push, backup, suggestions, analytics, file-manager, etc.)
              // is strictly NetworkOnly to prevent private or cross-user cache leakage.
              urlPattern: ({ url }: { url: URL }) => url.pathname.startsWith('/api/'),
              handler: 'NetworkOnly',
            },
            {
              // Public SSR lyrics pages for fast repeat reading & offline fallback.
              urlPattern: ({ sameOrigin, url }: { sameOrigin: boolean; url: URL }) =>
                sameOrigin && url.pathname.startsWith('/lyrics/'),
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-lyrics',
                cacheableResponse: { statuses: [200] },
                expiration: { maxEntries: 300, maxAgeSeconds: 3600, purgeOnQuotaError: true },
              },
            },
            {
              // External font CSS stylesheet (Vazirmatn) with offline resilience.
              urlPattern: ({ url }: { url: URL }) => url.origin === 'https://fonts.googleapis.com',
              handler: 'StaleWhileRevalidate',
              options: {
                cacheName: 'khime-fonts-css',
                cacheableResponse: { statuses: [0, 200] },
                expiration: { maxEntries: 10, maxAgeSeconds: 604800, purgeOnQuotaError: true },
              },
            },
            {
              // Immutable webfont binaries.
              urlPattern: ({ url }: { url: URL }) => url.origin === 'https://fonts.gstatic.com',
              handler: 'CacheFirst',
              options: {
                cacheName: 'khime-fonts-files',
                cacheableResponse: { statuses: [0, 200] },
                expiration: { maxEntries: 20, maxAgeSeconds: 2592000, purgeOnQuotaError: true },
              },
            },
          ],
        },
        devOptions: {
          enabled: false,
        },
        manifest: {
          id: '/',
          name: 'خیمه',
          short_name: 'خیمه',
          description: 'آرشیو جامع نوحه، مداحی، مناجات و متن نواها',
          theme_color: '#0b0f0f',
          background_color: '#0b0f0f',
          display: 'standalone',
          display_override: ['standalone', 'minimal-ui'],
          orientation: 'portrait',
          dir: 'rtl',
          lang: 'fa',
          start_url: '/?source=pwa',
          scope: '/',
          prefer_related_applications: false,
          categories: ['music', 'entertainment'],
          icons: [
            { src: '/pwa-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
            { src: '/pwa-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
            { src: '/pwa-maskable-192.png', sizes: '192x192', type: 'image/png', purpose: 'maskable' },
            { src: '/pwa-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
          ],
          shortcuts: [
            {
              name: 'کاوش',
              short_name: 'کاوش',
              description: 'کشف نواها و مداحی‌های جدید',
              url: '/explore',
              icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'جستجو',
              short_name: 'جستجو',
              description: 'جستجوی سریع نوا، مداح و متن',
              url: '/search',
              icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'علاقه‌مندی‌ها',
              short_name: 'علاقه‌مندی‌ها',
              description: 'نواهای ذخیره شده شما',
              url: '/favorites',
              icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
            {
              name: 'کتابخانه آفلاین',
              short_name: 'آفلاین',
              description: 'پخش نواهای دانلود شده بدون اینترنت',
              url: '/offline',
              icons: [{ src: '/pwa-192.png', sizes: '192x192', type: 'image/png' }],
            },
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
