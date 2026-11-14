import http from 'node:http';
import { createApp } from './src/http/app.mjs';
import { readPluginStatus } from './src/data/plugin-status.mjs';
import { startQuotaAutoRefresh } from './src/routes/actions.mjs';

const PORT = 7155;
const HOST = '127.0.0.1';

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
