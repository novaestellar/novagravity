export function handleAction(req, res, { actionAdapter }) {
  if (req.method !== 'POST') {
    res.writeHead(405, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ error: 'Method Not Allowed' }));
    return;
  }

  res.writeHead(501, { 'Content-Type': 'application/json' });
  res.end(
    JSON.stringify({
      available: false,
      handoff: 'Gunakan perintah resmi OpenCode `/ag` atau `opencode auth login google` di terminal untuk mengelola akun dan login.'
    })
  );
}
