import http from 'node:http';
import { loadEnvFile } from './src/data/env-file.mjs';

const PORT = 7155;
const HOST = '127.0.0.1';

// The README documents `cp .env.example .env`; load the optional file before
// importing modules that read process.env. Shell environment values win.
const env = loadEnvFile();
if (env.loaded) {
  console.log(`[novagravity] .env loaded (${env.applied.length} applied, ${env.skipped.length} overridden by the environment)`);
}

const [{ createApp }, { readPluginStatus }, { startQuotaAutoRefresh }] = await Promise.all([
  import('./src/http/app.mjs'),
  import('./src/data/plugin-status.mjs'),
  import('./src/routes/actions.mjs')
]);

const app = createApp({
  statusAdapter: readPluginStatus
});

// Keep models-cache.json (and every dashboard quota bar) honest, not 30h old.
startQuotaAutoRefresh();

const server = http.createServer(app);

server.listen(PORT, HOST, () => {
  console.log(`[novagravity] Running at http://${HOST}:${PORT}`);
});

const ipv6Server = http.createServer(app);
ipv6Server.on('error', () => {
  // Ignore if IPv6 loopback ::1 is unavailable on this host
});
ipv6Server.listen(PORT, '::1');

process.on('uncaughtException', (err) => {
  console.error('[novagravity uncaughtException]', err);
});

process.on('unhandledRejection', (err) => {
  console.error('[novagravity unhandledRejection]', err);
});
