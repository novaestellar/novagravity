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

const rest = `## Selesai

Semua 16 job selesai. Rantai penuh terverifikasi live.

| # | Job | Commit | Bukti |
|---|---|---|---|
| 1 | Auto-detect status akun + scheduler | \`8493127\` | 6 akun ter-check, \`sub=paid\`/\`trial\`/\`verify\` tertulis di vault |
| 2 | agy-swap permanen + daemon autostart | (di luar repo) | port 37919, \`/v1/health\` ok, 8 endpoint diuji |
| 3 | agy bridge (print-mode) | \`f7ae071\` | 4 skenario end-to-end |
| 4 | agy-swap client | \`57355e8\` | snapshot / doctor / swap / auto-swap |
| 5 | Dashboard v2 (panel live + swap log) | \`c840919\` | live: 2 paid, 3 trial, 1 gated |
| 6 | MCP HTTP server | \`b83df08\` | 8 tests |
| 7 | ACP client (protocol, session, transport) | \`b83df08\` | 36 tests |
| 8 | End-to-end toolcall | \`b83df08\` | agent memanggil tool, hasilnya balik |
| 9 | Katalog gabungan multi-akun | \`a5abf0c\` | 19 model, semua selectable, Claude Opus 5.5 + Carbon + Neon aktif |
| 10 | Rapikan dashboard + rotasi sadar-model | \`c52bfa1\` | tombol satu grup, quota panel pindah ke Models |
| 11 | Agent path di route + mode selection | \`09def9d\` | turn 1 tool_calls, turn 2 "sunny at 24C" |
| 12 | Rotasi akun milik daemon | \`3466eee\` | Claude model → daemon pindah ke akun Pro |
| 13 | Agent path jadi default, credential dilepas | \`9bd2611\` | legacy + junk token = 500; agent + junk token = 200 |
| 14 | Satu tabel akun + kuota live | \`c472062\` | dua tabel jadi satu |
| 15 | Perbaikan percakapan dua turn | \`371c7fa\` | tool result sampai ke agent |
| 16 | README + plan | (commit ini) | 773 tests |

**773 tests, 773 pass, 0 fail.** \`impeccable detect\`: \`[]\`.

## Verifikasi akhir, live

Rantai penuh: OpenCode → 9Router → novagravity → agy → Google.

\`\`\`
text, langsung ke novagravity      → HTTP 200  "FINAL_TEXT_OK"
text, lewat 9Router              → HTTP 200  "FINAL_ROUTER_OK"
tool call, lewat 9Router         → HTTP 200  get_weather {"city":"Jakarta"}
caller kirim hasil tool balik     → HTTP 200  "Jakarta is sunny at 24°C."
\`\`\`

Rotasi sadar-model (akun Trial dipaksa jadi active):

\`\`\`
model Gemini  → akun Trial melayani, active tidak berubah
model Claude  → daemon切 ke akun Pro, HTTP 200
\`\`\`

Credential:

\`\`\`
jalur legacy + token sampah → HTTP 500（token benar-benar dipakai）
jalur agent  + token sampah → HTTP 200（token tak ada di jalur ini）
\`\`\`

## Temuan dari audit dashboard (9 Des)

**a. Model yang bisa dilayani Pro tidak terlihat.** Catalog diambil dari akun aktif saja — kebetulan \`babangbebengbobong\` (Trial). Akibatnya \`claude-opus-5-5\` dan \`claude-sonnet-5-5\` berstatus \`disabled\`. Perbaikan: katalog gabungan, akun Pro ditanyakan lebih dulu.

**b. \`disabled\` bukan "tidak bisa dipakai".** Artinya akun itu tidak punya kuota untuk model itu. Karena katalog kini gabungan, model itu enabled dan rotasi otomatis yang memilih akun Pro.

**c. Rotasi harus sadar-model.** Claude, GPT, Carbon dan Neon hanya ada di akun Pro. Rotasi buta akan mengirim request Claude ke akun yang tak bisa menjawabnya — dan agent menolak model itu dengan pesan yang terbaca seperti "model rusak", bukan "akun salah".

**d. Blok quota pindah ke halaman Models.** Overview tinggal KPI dan grafik.

**e. Tombol accounts berantakan.** Heading panel = flex \`space-between\`, jadi heading + 4 tombol tersebar. Sekarang satu grup.

**f. Egress IP per akun dihapus.** Di jalur agy, \`agy\` yang bikin koneksi. Duplicate-IP detection hilang konsekuensinya. Proxy settings tetap (legacy path masih pakai).

## Yang Hilang / Berubah di Dashboard

| Data | Sebelum | Sesudah | Alasan |
|---|---|---|---|
| Active account | \`vault.activeIndex\` | daemon \`active_account\` | daemon yang pegang credential |
| Model catalog | akun aktif saja | gabungan, Pro di Dahulu | 2 akun Pro punya model ekstra |
| Egress IP per akun | ada | hilang | tak ada proxy per akun di jalur agy |
| Duplicate-IP detection | ada | hilang | konsekuensi egress |
| Model check / playground | gateway | jalur agy | harus lewat jalur yang sama |
| Quota per model | vault | vault + daemon | dua sumber |

## Yang tersisa

Tidak ada. Semua job selesai dan terverifikasi.

Yang **tidak** dikerjakan, dan alasannya:

- **Permission bridge ke UI OpenCode.** Tak perlu: tool call kembali ke OpenCode sebagai tool call OpenAI, jadi OpenCode sendiri yang minta izin ke user lalu mengeksekusi tool. Permission-nya milik pemanggil, bukan milik agent.
- **Egress isolation per akun.** Dihapus atas keputusan pemilik: di jalur agy, \`agy\` yang bikin koneksi, jadi tak ada alamat per akun yang bisa diukur.
- **ACP untuk Claude Code / Codex.** Di luar scope.
- **Multi-provider di 9Router.** Di luar scope.

## Risks yang masih hidup

| Risiko | Mitigasi yang sudah ada |
|---|---|
| Agent path gagal | \`NOVAGRAVITY_AGENT_PATH=0\` mengembalikan jalur legacy tanpa ubah kode |
| Daemon mati | Permintaan tetap jalan di akun aktif; panel bilang "not running" |
| Konversasi tool terputus | Kunci percakapan dibangun dari tools, yang sama tiap turn |
| Rotasi boros | \`agent-swap\` punya batas per jam dan per hari; move yang tak berguna tak dilakukan |
| Tool bentrok nama | Prefix namespace; nama tool client dipertahankan apa adanya |
| Prompt injection lewat tool result | Hasil tool diperlakukan sebagai data, bukan instruksi |

## Di luar scope

- ACP untuk Claude Code / Codex
- Multi-provider di 9Router
- Egress isolation per akun (sudah diputuskan: dihapus)
`;

fs.writeFileSync(file, head + rest, 'utf8');
console.log('plan finalised');
