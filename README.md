# novagravity

Dashboard lokal untuk akun, model, dan rate limit Antigravity di OpenCode.
Antarmuka mengikuti visual novamini (lilac, kartu lembut, dark/light) dengan
fungsi yang berbeda: verifikasi akun, katalog live, uji model, dan grafik.

## Ringkas

- **Nama**: `novagravity`
- **Alamat**: `127.0.0.1:7155` (hanya loopback)
- **Bahasa**: Indonesia (default), English, 中文
- **Tema**: gelap dan terang
- **Kredensial**: tidak ada client id / secret / token di repo ini. Semua dibaca
  dari paket resmi `opencode-antigravity-auth` yang sudah dipasang OpenCode.

## Halaman

1. **ringkasan** — KPI akun/model/kuota/uji, status verifikasi Google, notice
   kebijakan Google, grafik rate limit per keluarga model, grafik pemakaian uji.
2. **akun** — pool akun dari vault plugin, tombol hubungkan akun (OAuth resmi),
   status paket dan verifikasi.
3. **model & kuota** — katalog live dari `fetchAvailableModels`: keluarga,
   sisa kuota, waktu reset, notice per model.
4. **uji model** — kirim permintaan nyata ke Google Cloud Code, tampilkan teks,
   latensi, token, dan tombol verifikasi bila gateway menolak.
5. **aktivitas** — log permintaan nyata yang dikirim dari dashboard ini.
6. **pengaturan** — alamat, integrasi, dan sumber kredensial.

## Verifikasi akun

Google dapat menandai akun dengan `VALIDATION_REQUIRED`. Dashboard membaca
status lewat `loadCodeAssist`, menampilkan alasannya, dan menyediakan tombol
**buka verifikasi** yang membuka URL verifikasi resmi Google. Halaman Google
memakai `X-Frame-Options: DENY`, jadi tidak bisa ditanam di dalam dashboard;
konfirmasi login/verifikasi tetap milik Google, bukan milik aplikasi ini.

## Arsitektur

- `server.mjs` — daemon HTTP loopback pada port 7155.
- `src/http/app.mjs` — routing same-origin dan penyajian aset statis.
- `src/data/antigravity.mjs` — jembatan ke paket plugin resmi: token, OAuth,
  `loadCodeAssist`, `fetchAvailableModels`, `streamGenerateContent`, pemetaan
  keluarga kuota, dan ekstraksi URL verifikasi.
- `src/data/plugin-status.mjs` — pembaca vault tersanitasi + pembaca cache model.
- `src/data/activity.mjs` — log aktivitas nyata (maks 500 entri).
- `src/routes/actions.mjs` — endpoint verifikasi, OAuth, refresh katalog, chat.
- `public/` — SPA 6 halaman.
- `src/data/models-cache.json` — snapshot katalog terakhir (dibuat oleh
  `POST /api/action/refresh-models`).

## Endpoint

| Metode | Path | Fungsi |
| --- | --- | --- |
| GET | `/api/status` | vault tersanitasi + katalog + kuota + notice |
| GET | `/api/action/verify-status` | status kelayakan akun + URL verifikasi |
| GET | `/api/action/oauth-start` | mulai OAuth resmi Antigravity |
| POST | `/api/action/refresh-models` | tarik katalog live dan simpan cache |
| POST | `/api/action/chat` | uji inferensi nyata |
| GET | `/api/action/activity` | log + ringkasan aktivitas |

## Menjalankan

```bash
npm test
npm start
```

Buka `http://127.0.0.1:7155`.
