const path = require('node:path');
const fs = require('node:fs');
const { spawn } = require('node:child_process');

const scope = process.argv[2] || 'all';
const port = process.argv[3] || process.env.PORT || '3000';

const root = path.join(__dirname, '..');
const serverTs = path.join(root, 'server.ts');
const tsxCli = path.join(root, 'node_modules', 'tsx', 'dist', 'cli.mjs');

// PM2 used to run `interpreter: npx` + `interpreter_args: tsx`, which resolves
// incorrectly on some hosts (`Cannot find module '.../tsx'`). Always boot
// the TypeScript server through Node. Prefer the tsx CLI file; if missing,
// fall back to `node --import tsx` (Node 18+).
const spawnArgs = fs.existsSync(tsxCli)
  ? { argv: [tsxCli, serverTs], hint: 'tsx/cli' }
  : { argv: ['--import', 'tsx', serverTs], hint: 'node --import tsx' };

const child = spawn(process.execPath, spawnArgs.argv, {
  cwd: root,
  stdio: 'inherit',
  env: {
    ...process.env,
    MONTIBOX_API_SCOPE: scope,
    MONTIBOX_SERVE_WEB: scope === 'all' ? '1' : '0',
    PORT: String(port),
  },
});

child.on('error', (err) => {
  console.error('[run-service] Failed to spawn server (' + spawnArgs.hint + '):', err.message);
  console.error('[run-service] cwd=', root, 'tsxCli exists=', fs.existsSync(tsxCli));
  console.error('[run-service] Run: cd', root, '&& npm install');
  process.exit(1);
});

child.on('exit', (code, signal) => {
  if (signal) {
    process.kill(process.pid, signal);
    return;
  }
  process.exit(code || 0);
});
