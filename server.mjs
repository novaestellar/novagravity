import http from 'node:http';
import path from 'node:path';
import os from 'node:os';
import { loadEnvFile } from './src/data/env-file.mjs';
import { SERVER_PORT, SERVER_HOST } from './src/data/server-address.mjs';

const PORT = SERVER_PORT;
const HOST = SERVER_HOST;

// The README documents `cp .env.example .env`; load the optional file before
// importing modules that read process.env. Shell environment values win.
const env = loadEnvFile();
if (env.loaded) {
  console.log(`[novagravity] .env loaded (${env.applied.length} applied, ${env.skipped.length} overridden by the environment)`);
}

const [{ createApp }, { readPluginStatus }, { startQuotaAutoRefresh, startStatusAutoRefresh }, { setProxyRoutingEnabled }, { readJsonFile }, { refreshUserAgent }, { applyBudgetLimits }, { startAgyOrphanReaper }, { agentPoolPids }] = await Promise.all([
  import('./src/http/app.mjs'),
  import('./src/data/plugin-status.mjs'),
  import('./src/routes/actions.mjs'),
  import('./src/data/proxy-agents.mjs'),
  import('./src/data/json-io.mjs'),
  import('./src/data/antigravity.mjs'),
  import('./src/data/account-rate-budget.mjs'),
  import('./src/data/agy-reaper.mjs'),
  import('./src/data/agent-runtime.mjs')
]);

// The proxy routing switch lives with the other settings. It is off unless
// the file says otherwise, so a fresh install behaves exactly as before.
const settingsPath = path.join(os.homedir(), '.config', 'opencode', 'novagravity-settings.json');
try {
  const settings = await readJsonFile(settingsPath);
  setProxyRoutingEnabled(settings.egressProxyRouting === true);
  if (settings.egressProxyRouting === true) {
    console.log('[novagravity] egress proxy routing is ON');
  }
  // A budget the user tightened has to survive a restart, otherwise the
  // panel would show a limit that the server is not actually enforcing.
  if (settings.budgetLimits) {
    const applied = applyBudgetLimits(settings.budgetLimits);
    console.log(`[novagravity] request budget: ${applied.maxPerMinute}/min per account, ${applied.minGapMs}ms gap, ${applied.poolMaxPerMinute}/min pool`);
  }
} catch {
  setProxyRoutingEnabled(false);
}

const app = createApp({
  statusAdapter: readPluginStatus
});

// Keep models-cache.json (and every dashboard quota bar) honest, not 30h old.
startQuotaAutoRefresh();

// Keep each account's real state honest too: suspended, verification-gated,
// paid or trial. The check calls Google's metadata endpoint, which costs no
// quota, so it can run on a timer instead of waiting for a request to fail.
startStatusAutoRefresh();

// Reap agent processes left behind by a failed start or a previous server.
// Tracked pool sessions are kept; untracked children and dead-parent orphans
// are cleaned up at boot and on a timer.
startAgyOrphanReaper({ getLivePids: agentPoolPids });

// The outbound client reports the official Antigravity Hub release in its
// User-Agent. The plugin resolves that release at its own startup, so
// novagravity would otherwise keep reporting a version that is many releases
// behind. Refresh it here too: once at boot and then on the same cadence the
// plugin uses. A failed lookup keeps the current User-Agent, so this can
// never break the request path.
const userAgentTimer = setInterval(() => {
  void refreshUserAgent().catch(() => {});
}, 3 * 60 * 60 * 1000);
userAgentTimer.unref?.();
void refreshUserAgent({ force: true })
  .then((state) => {
    if (state?.userAgent) console.log(`[novagravity] outbound User-Agent: ${state.userAgent}`);
  })
  .catch(() => {});

const server = http.createServer(app);

server.listen(PORT, HOST, () => {
  console.log(`[novagravity] Running at http://${HOST}:${PORT}`);
});

const ipv6Server = http.createServer(app);
ipv6Server.on('error', () => {
  // Ignore if IPv6 loopback ::1 is unavailable on this host
});
ipv6Server.listen(PORT, '::1');

// A broken log pipe (the launching terminal closed) must not reach uncaughtException:
// its handler logs to the same pipe, which fails again, forever.
process.stdout.on('error', () => {});
process.stderr.on('error', () => {});

process.on('uncaughtException', (err) => {
  console.error('[novagravity uncaughtException]', err);
});

process.on('unhandledRejection', (err) => {
  console.error('[novagravity unhandledRejection]', err);
});
