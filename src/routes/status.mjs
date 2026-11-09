const SECRET_PATTERNS = [
  /token/i,
  /secret/i,
  /auth/i,
  /verifier/i,
  /ticket/i,
  /fingerprint/i,
  /password/i,
  /key/i,
  /session/i
];

function isSecretKey(key) {
  if (
    key === 'addedAt' ||
    key === 'lastUsed' ||
    key === 'activeIndex' ||
    key === 'activeIndexByFamily' ||
    key === 'projectId' ||
    key === 'maxTokens' ||
    key === 'maxOutputTokens'
  ) {
    return false;
  }
  return SECRET_PATTERNS.some((pattern) => pattern.test(key));
}

export function sanitizePayload(obj) {
  if (obj === null || typeof obj !== 'object') {
    return obj;
  }
  if (Array.isArray(obj)) {
    return obj.map(sanitizePayload);
  }

  const clean = {};
  for (const [key, value] of Object.entries(obj)) {
    if (isSecretKey(key)) {
      continue;
    }
    if (key === 'verificationUrl') {
      continue;
    }
    if (typeof value === 'object' && value !== null) {
      clean[key] = sanitizePayload(value);
    } else {
      clean[key] = value;
    }
  }
  return clean;
}

export function handleStatus(req, res, { statusAdapter }) {
  if (req.method !== 'GET') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  statusAdapter()
    .then((status) => {
      const sanitized = sanitizePayload(status);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(sanitized));
    })
    .catch((err) => {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Internal Server Error', message: err.message }));
    });
}
