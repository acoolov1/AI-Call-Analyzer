// Paths are resolved relative to this config file's location, so the whole
// project can live at any path (e.g. renamed/moved) with no edits required.
const path = require('path');
const ROOT = __dirname;
const BACKEND = path.join(ROOT, 'backend');
const FRONTEND = path.join(ROOT, 'frontend');

module.exports = {
  apps: [
    {
      name: 'wisecall-backend',
      cwd: BACKEND,
      script: 'src/server.js',
      interpreter: 'node',
      env: {
        NODE_ENV: 'production',
        PORT: 3000
      },
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '500M',
      error_file: path.join(BACKEND, 'pm2-error.log'),
      out_file: path.join(BACKEND, 'pm2-out.log'),
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true
    },
    {
      name: 'wisecall-frontend',
      cwd: FRONTEND,
      script: 'node_modules/.bin/next',
      args: 'start',
      interpreter: 'node',
      env: {
        NODE_ENV: 'production',
        PORT: 3001
      },
      instances: 1,
      autorestart: true,
      watch: false,
      max_memory_restart: '300M',
      error_file: path.join(FRONTEND, 'pm2-error.log'),
      out_file: path.join(FRONTEND, 'pm2-out.log'),
      log_date_format: 'YYYY-MM-DD HH:mm:ss Z',
      merge_logs: true
    }
  ]
};

