const path = require('path');
const root = __dirname;
const runner = path.join(root, 'scripts', 'run-service.cjs');

module.exports = {
  apps: [
    {
      name: 'khime-web',
      script: runner,
      args: 'all 3000',
      cwd: root,
      interpreter: 'node',
      watch: false,
      env: {
        NODE_ENV: 'production',
        PORT: 3000,
        MONTIBOX_API_SCOPE: 'all',
        MONTIBOX_SERVE_WEB: '1',
        KHIME_API_SCOPE: 'all',
        KHIME_SERVE_WEB: '1',
        KHIME_ALLOWED_HOSTS: 'web.khime.app,localhost',
      },
    },
    {
      name: 'db-backup',
      script: 'scripts/mongo-backup.sh',
      cwd: root,
      interpreter: 'bash',
      cron_restart: '0 */3 * * *',
      autorestart: false,
      watch: false,
    },
  ],
};
