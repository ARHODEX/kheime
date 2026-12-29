#!/usr/bin/env node
/**
 * Regenerates openapi/khime.routes.json (machine index) and docs/API_REFERENCE.md
 * from server.ts + lib/routes/*.ts
 * Public Swagger spec is hand-maintained: openapi/khime.public.yaml
 * Run: npm run openapi
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.join(__dirname, '..');
const routesOut = path.join(root, 'openapi', 'khime.routes.json');
const legacyOpenApi = path.join(root, 'openapi', 'khime.openapi.json');
const docsPath = path.join(root, 'docs', 'API_REFERENCE.md');

const routesDir = path.join(root, 'lib', 'routes');
const routeModuleFiles = fs.existsSync(routesDir)
  ? fs
      .readdirSync(routesDir)
      .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts') && !f.endsWith('.spec.ts'))
      .sort()
      .map((f) => path.join(routesDir, f))
  : [];

const sourceFiles = [
  path.join(root, 'server.ts'),
  path.join(root, 'lib', 'services', 'batchCatalogCompletion.ts'),
  ...routeModuleFiles,
];

const routeRe = /(?:app|router)\.(get|post|put|delete|patch)\(\s*['"`]([^'"`]+)['"`]/g;
const routes = [];

for (const file of sourceFiles) {
  if (!fs.existsSync(file)) continue;
  const src = fs.readFileSync(file, 'utf8');
  let m;
  while ((m = routeRe.exec(src)) !== null) {
    routes.push({
      method: m[1].toUpperCase(),
      path: m[2],
      file: path.relative(root, file).replace(/\\/g, '/'),
    });
  }
}

const tagFor = (p) => {
  if (p.startsWith('/api/admin') || p.startsWith('/api/docs') || p.startsWith('/api/manager')) return 'Admin';
  if (p.startsWith('/api/reports') || p === '/api/music/report' || p === '/api/playlists/report' || p === '/api/feedback') return 'Reports';
  if (p.startsWith('/api/home/promo-slides')) return 'Promo';
  if (p.startsWith('/api/analytics')) return 'Analytics';
  if (p.startsWith('/api/share')) return 'Share';
  if (p.startsWith('/api/auth')) return 'Auth';
  if (p.startsWith('/api/namayeh')) return 'Namayeh';
  if (p.startsWith('/api/artists') || p.startsWith('/api/artist/')) return 'Artists';
  if (p.startsWith('/api/playlists') || p.includes('/playlist')) return 'Playlists';
  if (p.startsWith('/api/music') || p.startsWith('/api/stream') || p.startsWith('/api/cover') || p.startsWith('/api/lyrics')) return 'Playback';
  if (p.startsWith('/api/browse') || p.startsWith('/api/catalog') || p.startsWith('/api/suggestions') || p.startsWith('/api/search') || p.startsWith('/api/albums')) return 'Catalog';
  if (p.startsWith('/api/user/offline-library')) return 'Offline';
  if (p.startsWith('/api/user') || p.startsWith('/api/users')) return 'Users';
  if (p.startsWith('/api/telpat') || p.startsWith('/api/mahfel')) return 'Realtime';
  if (p.startsWith('/api/push') || p.startsWith('/api/notifications')) return 'Notifications';
  return 'Core';
};

const deduped = [];
const seen = new Set();
for (const r of routes) {
  if (!r.path.startsWith('/api/')) continue;
  const key = `${r.method} ${r.path}`;
  if (seen.has(key)) continue;
  seen.add(key);
  deduped.push({ ...r, tag: tagFor(r.path) });
}

deduped.sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));

fs.mkdirSync(path.dirname(routesOut), { recursive: true });
fs.writeFileSync(
  routesOut,
  JSON.stringify(
    {
      generatedAt: new Date().toISOString(),
      publicSpec: '/api/docs/openapi.yaml',
      count: deduped.length,
      routes: deduped,
    },
    null,
    2,
  ) + '\n',
);

if (fs.existsSync(legacyOpenApi)) {
  fs.unlinkSync(legacyOpenApi);
}

const byTag = {};
for (const r of deduped) {
  if (!byTag[r.tag]) byTag[r.tag] = [];
  byTag[r.tag].push(`| \`${r.method}\` | \`${r.path}\` | \`${r.file}\` |`);
}

let md = `# Khime API Reference\n\n`;
md += `**Swagger UI (curated):** [\`/api/docs\`](https://web.khime.app/api/docs)\n\n`;
md += `**OpenAPI (mobile/public):** \`/api/docs/openapi.yaml\`\n\n`;
md += `**Full route index:** \`/api/docs/routes.json\` (${deduped.length} endpoints)\n\n`;
md += `**Auth:** Cookie session (\`connect.sid\` with \`credentials: include\`) OR Mobile/API Bearer token (\`Authorization: Bearer khm_...\`).\n\n`;
md += `Regenerate route index: \`npm run openapi\`\n\n`;

for (const tag of Object.keys(byTag).sort()) {
  md += `## ${tag}\n\n| Method | Path | Source |\n|--------|------|--------|\n${byTag[tag].sort().join('\n')}\n\n`;
}

md += `## Jam (Socket.IO)\n\nPath: \`/socket.io\`. Prefer WebSocket transport. Supports session cookie or Bearer auth.\n`;

fs.writeFileSync(docsPath, md);
console.log(`Khime routes index: ${deduped.length} routes → ${routesOut}`);
console.log(`Public Swagger: openapi/khime.public.yaml (hand-maintained)`);
