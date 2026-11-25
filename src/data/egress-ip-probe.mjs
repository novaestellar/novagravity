import { spawn } from 'node:child_process';
import { isIP } from 'node:net';

const DEFAULT_ENDPOINT = 'https://api.ipify.org';
const DEFAULT_TIMEOUT_SECONDS = 20;

function runCurl(args) {
  return new Promise((resolve) => {
    const child = spawn('curl.exe', args, { windowsHide: true });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => { stdout += d.toString(); });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (error) => {
      resolve({ code: -1, stdout, stderr: `${stderr}${error.message}` });
    });
    child.on('close', (code) => {
      resolve({ code: code ?? -1, stdout, stderr });
    });
  });
}

/**
 * Measure the egress IP an account would use for Google traffic.
 *
 * The measurement runs through curl rather than fetch because a per-account
 * proxy is a transport concern: fetch in Node resolves its proxy from the
 * process environment at startup, so it cannot pick a different proxy per
 * request. curl takes the proxy as an argument, which is exactly the shape
 * this needs.
 */
export async function probeEgressIpWithCurl({
  run = runCurl,
  endpoint = process.env.NOVAGRAVITY_EGRESS_IP_URL || DEFAULT_ENDPOINT,
  proxyUrl = null,
  sessionKey = null,
  timeoutSeconds = DEFAULT_TIMEOUT_SECONDS
} = {}) {
  const url = new URL(endpoint);
  if (url.protocol !== 'https:') {
    throw new Error('Egress IP probe endpoint must use HTTPS');
  }

  const args = ['-s', '--max-time', String(timeoutSeconds)];
  if (proxyUrl) args.push('-x', proxyUrl);
  // A sticky proxy pins one exit per session key. The key has to reach the
  // proxy in the CONNECT request, so it goes in as a proxy header: curl only
  // forwards a plain -H header to the origin, not to the proxy.
  if (proxyUrl && sessionKey) args.push('--proxy-header', `X-NP-Session: ${sessionKey}`);
  args.push(url.toString());

  const result = await run(args);
  if (result.code !== 0) {
    const detail = String(result.stderr || '').trim().slice(0, 200);
    throw new Error(`Egress IP probe failed (curl exit ${result.code})${detail ? `: ${detail}` : ''}`);
  }

  const ip = String(result.stdout || '').trim();
  if (isIP(ip) === 0) {
    throw new Error('Egress IP probe did not return a valid IP');
  }

  return { ip, source: proxyUrl ? 'proxy' : 'host' };
}
