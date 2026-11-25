import { spawn } from 'node:child_process';

const DEFAULT_PROBE_URL = 'https://api.ipify.org';

function runCurl(args) {
  return new Promise((resolve) => {
    const child = spawn('curl.exe', args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (error) => resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` }));
    child.on('close', (code) => resolve({ code: code ?? -1, stdout, stderr }));
  });
}

/**
 * Check whether the configured egress proxy is actually there.
 *
 * A proxy address in the settings says nothing about whether the listener is
 * running, and a measurement that silently fails leaves the dashboard looking
 * healthy. The check has to go through the proxy the same way real traffic
 * does: a plain GET to a proxy port is rejected with 400 by design, because
 * it is not a proxied request. So the probe uses curl with the proxy as the
 * transport and asks the proxy for its own address.
 */
export async function describeProxyEndpoint({
  run = runCurl,
  endpoint = '',
  probeUrl = DEFAULT_PROBE_URL,
  timeoutSeconds = 15
} = {}) {
  const url = String(endpoint || '').trim();
  if (!url) {
    return { reachable: false, error: null, probe: null };
  }

  const result = await run([
    '-s', '--max-time', String(timeoutSeconds),
    '-x', url,
    probeUrl
  ]);

  if (result.code !== 0) {
    const detail = String(result.stderr || '').trim().slice(0, 200);
    return {
      reachable: false,
      error: detail || `The proxy could not be reached (curl exit ${result.code}).`,
      probe: url
    };
  }

  const ip = result.stdout.trim();
  return {
    reachable: true,
    error: null,
    probe: url,
    ip: /^[0-9a-fA-F.:]{3,45}$/.test(ip) ? ip : null
  };
}
