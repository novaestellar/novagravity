import http from 'node:http';
import { createApp } from './src/http/app.mjs';
import { readPluginStatus } from './src/data/plugin-status.mjs';

const PORT = 7155;
const HOST = '127.0.0.1';

const app = createApp({
  statusAdapter: readPluginStatus
});

const server = http.createServer(app);

server.listen(PORT, HOST, () => {
  console.log(`[novagravity] Running at http://${HOST}:${PORT}`);
});
