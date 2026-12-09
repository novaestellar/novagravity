import fs from 'node:fs';
import path from 'node:path';

const file = path.resolve('docs/superpowers/plans/2026-12-09-agy-transport-migration.md');
const text = fs.readFileSync(file, 'utf8');

const marker = '## Sisa';
const index = text.indexOf(marker);
if (index === -1) {
  console.error('marker not found');
  process.exit(1);
}

const head = text.slice(0, index);

const rest = `## Sisa

| # | Job | Estimasi | Status |
|---|---|---|---|
| 13 | Permission bridge → OpenCode UI | 1 jam | partially (sudah di session, belum ke UI) |
| 14 | Matikan jalur legacy (credential inference + UA spoof) | 1 jam | flag sudah ada, belum diaktifkan |
| 15 | Gabungkan panel Account Pool + live | 1 jam | menunggu Job 14 |
| 16 | README + HANDOFF | 1 jam | sebagian |

## Temuan dari audit dashboard (9 Des)

**a. Model yang bisa dilayani Pro tidak terlihat.**
Catalog diambil dari **akun aktif saja** — kebetulan \`babangbebengbobong\` (Trial). Akibatnya \`claude-opus-5-5\` & \`claude-sonnet-5-5\` berstatus \`disabled\`, dan \`gemini-4-carbon\`/\`gemini-4-neon\` juga. Yang Pro punya tak terlihat di Overview.

Perbaikan: katalog **gabungan** — flagship dari akun Pro, sisanya dari akun biasa. Alias \`*-disabled\` → nama asli (\`claude-opus-5-5-disabled\` → \`claude-opus-5-5-high\`), karena \`agy\` memakai nama tanpa suffix.

**b. \`disabled\` bukan "tidak bisa dipakai".**
Artinya: **akun itu tidak punya kuota untuk model itu**. Karena katalog kini gabungan, model itu enabled dan **rotasi otomatis** yang memilih akun Pro saat request model itu datang.

**c. Rotasi harus sadar-model.**
Claude & GPT hanya ada di akun Pro; Gemini ada di semua. Rotasi buta akan mengirim request Claude ke akun yang tak bisa menjawabnya. \`model-aware-rotation.mjs\` membaca entitlement dari katalog.

**d. Blok quota pindah ke halaman Models.**
Overview tinggal KPI + grafik. Quota panel di Models, dekat dengan katalog yang dijelaskannya.

**e. Tombol accounts berantakan.**
Heading panel = flex \`space-between\`, jadi heading + 4 tombol tersebar. Sekarang satu grup (\`.panel-actions\`).

**f. Egress IP per akun dihapus.**
Di jalur agy, \`agy\` yang bikin koneksi — tak ada alamat per akun untuk diukur. Duplicate-IP detection hilang konsekuensinya. Proxy settings tetap (legacy path masih pakai).

## Yang Hilang / Berubah di Dashboard

| Data | Sebelum | Sesudah | Alasan |
|---|---|---|---|
| Active account | \`vault.activeIndex\` | daemon \`active_account\` | daemon yang entitled |
| Model catalog | akun aktif saja | **gabungan**, Pro di Dahulu | 2 akun Pro punya model ekstra |
| Egress IP per akun | ada | **hilang** | tak ada proxy per akun di jalur agy |
| Duplicate-IP detection | ada | **hilang** | konsekuensi egress |
| Model check / playground | gateway | jalur agy | harus lewat jalur yang sama |
| Quota per model | vault | vault + daemon | dua sumber |

## Risiko & Uji

| Risiko | Cara uji | Mitigasi |
|---|---|---|
| ACP handshake gagal | tes handshake standalone | fallback ke print-mode |
| Tool tak pernah dipanggil | e2e dengan tool sederhana | error jelas, bukan diam |
| Permission macet | tes deny | timeout + default deny (fail-closed) |
| MCP server crash | kill mid-request | retry sekali, lalu error jelas |
| Session bocor | 50 request lalu cek proses | reuse session, kill saat idle |
| Stream putus | abort di tengah | parser partial-tolerant |
| 429 tanpa rotasi | 429 saat ACP | baca dari stderr, panggil \`/v1/swap\` |
| Throughput turun | 20 request paralel | print-mode tetap cepat |
| Tool bentrok nama | bandingkan nama | prefix namespace |
| Prompt injeksi via tool result | tool result berisi instruksi | hasil diperlakukan sebagai data |

## Kriteria Selesai

- [x] Toolcall OpenCode lewat agy (proven live)
- [x] Text-only tetap jalan dan streaming
- [x] E2E lewat 9Router
- [ ] Permission diputuskan OpenCode (UI)
- [ ] Credential tak dipegang novagravity untuk inference (legacy masih aktif, di balik flag)
- [x] Dashboard tak menampilkan data basi
- [x] Semua test hijau (754)

## Di Luar Scope

- ACP untuk Claude Code / Codex
- Multi-provider di 9Router
- Egress isolation per akun (sudah diputuskan: dihapus)
`;

fs.writeFileSync(file, head + rest, 'utf8');
console.log('plan updated');
