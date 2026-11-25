import test from 'node:test';
import assert from 'node:assert/strict';

import { probeEgressIpWithCurl } from '../src/data/egress-ip-probe.mjs';

function fakeCurl(result) {
  const calls = [];
  const run = async (args) => {
    calls.push(args);
    return result;
  };
  return { run, calls };
}

test('the_probe_reports_the_ip_measured_over_the_host_connection', async () => {
  const curl = fakeCurl({ code: 0, stdout: '203.0.113.5\n', stderr: '' });

  const result = await probeEgressIpWithCurl({ run: curl.run, endpoint: 'https://ip.example.test' });

  assert.equal(result.ip, '203.0.113.5');
  assert.equal(result.source, 'host');
  assert.equal(curl.calls.length, 1);
  assert.equal(curl.calls[0].includes('-x'), false, 'the host probe must not use a proxy flag');
});

test('the_probe_reports_the_ip_measured_over_the_account_proxy', async () => {
  const curl = fakeCurl({ code: 0, stdout: '198.51.100.7', stderr: '' });

  const result = await probeEgressIpWithCurl({
    run: curl.run,
    endpoint: 'https://ip.example.test',
    proxyUrl: 'http://user:secret@proxy.example:8080'
  });

  assert.equal(result.ip, '198.51.100.7');
  assert.equal(result.source, 'proxy');
  const proxyFlag = curl.calls[0][curl.calls[0].indexOf('-x') + 1];
  assert.equal(proxyFlag, 'http://user:secret@proxy.example:8080');
});

test('a_failed_probe_reports_the_curl_exit_code_and_stderr', async () => {
  const curl = fakeCurl({ code: 56, stdout: '', stderr: 'CONNECT tunnel failed' });

  await assert.rejects(
    probeEgressIpWithCurl({ run: curl.run, endpoint: 'https://ip.example.test' }),
    (error) => {
      assert.match(error.message, /56/);
      assert.match(error.message, /CONNECT tunnel failed/);
      return true;
    }
  );
});

test('a_probe_that_returns_something_other_than_an_ip_is_rejected', async () => {
  const curl = fakeCurl({ code: 0, stdout: '<html>proxy auth</html>', stderr: '' });

  await assert.rejects(
    probeEgressIpWithCurl({ run: curl.run, endpoint: 'https://ip.example.test' }),
    /valid IP/
  );
});

test('an_empty_probe_response_is_rejected', async () => {
  const curl = fakeCurl({ code: 0, stdout: '   ', stderr: '' });

  await assert.rejects(
    probeEgressIpWithCurl({ run: curl.run, endpoint: 'https://ip.example.test' }),
    /valid IP/
  );
});

test('the_probe_sends_the_session_key_as_a_proxy_header', async () => {
  const curl = fakeCurl({ code: 0, stdout: '198.51.100.9', stderr: '' });

  await probeEgressIpWithCurl({
    run: curl.run,
    endpoint: 'https://ip.example.test',
    proxyUrl: 'http://127.0.0.1:8128',
    sessionKey: 'novagravity-abc123'
  });

  const args = curl.calls[0];
  const headerIndex = args.indexOf('--proxy-header');
  assert.notEqual(headerIndex, -1, 'the session key must travel as a proxy header');
  assert.equal(args[headerIndex + 1], 'X-NP-Session: novagravity-abc123');
});

test('the_probe_sends_no_session_header_without_a_session_key', async () => {
  const curl = fakeCurl({ code: 0, stdout: '198.51.100.9', stderr: '' });

  await probeEgressIpWithCurl({
    run: curl.run,
    endpoint: 'https://ip.example.test',
    proxyUrl: 'http://127.0.0.1:8118'
  });

  assert.equal(curl.calls[0].includes('--proxy-header'), false);
});

test('the_endpoint_must_use_https', async () => {
  const curl = fakeCurl({ code: 0, stdout: '203.0.113.5', stderr: '' });

  await assert.rejects(
    probeEgressIpWithCurl({ run: curl.run, endpoint: 'http://ip.example.test' }),
    /HTTPS/
  );
  assert.equal(curl.calls.length, 0, 'no request may be sent to an insecure endpoint');
});
