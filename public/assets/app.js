/* novagravity dashboard — local, read-first UI over the official OpenCode plugin */

const state = {
  page: 'overview',
  status: null,
  verification: null,
  activity: null,
  loading: false,
  charts: { rate: null, usage: null }
};

const PAGE_IDS = ['overview', 'accounts', 'models', 'playground', 'activity', 'settings'];

const UI_TEXT = {
  id: {
    overview: 'ringkasan', accounts: 'akun', models: 'model & kuota', playground: 'uji model', activity: 'aktivitas', settings: 'pengaturan',
    nav_overview: 'ringkasan', nav_accounts: 'akun', nav_models: 'model & kuota', nav_playground: 'uji model', nav_activity: 'aktivitas', nav_settings: 'pengaturan',
    plugin_connected: 'plugin terhubung', plugin_stale: 'vault tidak terbaca', refresh: '↻ muat ulang', theme: '🌓 tema', language: 'ID · EN · 文',
    verification_badge: 'butuh verifikasi',
    kpi_accounts: 'akun di pool', kpi_accounts_sub: 'vault opencode antigravity',
    kpi_models: 'model aktif', kpi_models_sub: 'katalog gateway google cloud code',
    kpi_quota: 'sisa kuota terendah', kpi_quota_sub: 'rate limit keluarga model',
    kpi_requests: 'uji model hari ini', kpi_requests_sub: 'permintaan nyata dari dashboard',
    verified_ok: 'akun lolos verifikasi',
    verify_title: 'akun butuh verifikasi Google',
    verify_body: 'Google meminta konfirmasi sekali untuk akun ini. Konfirmasi tetap harus diselesaikan di halaman Google (login + verifikasi), tetapi tautannya dibuka langsung dari dashboard ini.',
    verify_open: 'buka verifikasi', verify_check: 'cek ulang', verify_checking: 'memeriksa…', verify_done: 'sudah diverifikasi, tidak ada tindakan',
    add_account: '+ hubungkan akun', oauth_wait: 'menunggu Google mengembalikan akun… jangan tutup tab ini.',
    rate_title: 'rate limit per keluarga model', rate_sub: 'sisa kuota per model dari Google Cloud Code + Gemini CLI',
    rate_empty: 'belum ada data kuota. klik muat ulang.',
    usage_title: 'pemakaian uji model', usage_sub: 'jumlah permintaan nyata per model yang dikirim dari dashboard ini',
    usage_empty: 'belum ada permintaan. jalankan uji model untuk mengisi grafik ini.',
    reset_in: 'reset dalam', reset_unknown: 'reset tidak diketahui',
    request_count: 'permintaan', token_count: 'token terpakai', quota_notice: 'Catatan: model Claude berbagi satu bucket kuota; Gemini CLI quota ditampilkan per model.',
    gateway_refresh: 'sinkronkan kuota live', gateway_refreshed: 'data gateway diperbarui',
    family_claude: 'claude · kuota bersama', family_gemini_pro: 'gemini pro · kuota bersama', family_gemini_flash: 'gemini flash · kuota bersama', family_other: 'lainnya',
    argon_notice: 'Gemini 4 Argon tercantum di katalog Google, tetapi ditandai unavailable untuk paket akun ini. Tombol uji tidak akan mengirim model yang dinonaktifkan.',
    model_alias_note: 'Nama tampilan Google lama dipertahankan; ID gateway asli terlihat di bawah nama.',
    not_verified_chat: 'Akun sudah terverifikasi, tetapi gateway masih menolak permintaan. Coba segarkan status dan uji lagi.',
    rate_all_full: 'Gateway melaporkan 100% karena belum ada permintaan yang dilayani. Angka ini akan turun setelah verifikasi akun selesai dan uji model berhasil.',
    rate_partial: 'Sisa kuota terendah dipakai sebagai batas aman keluarga model.',
    accounts_summary: 'ringkasan pool akun', email: 'email', status: 'status', project: 'project', action: 'aksi', no_accounts: 'Belum ada akun di vault OpenCode.',
    accounts_title: 'pool akun', enabled: 'aktif', disabled: 'nonaktif', tier: 'paket',
    model_catalog: 'katalog model antigravity', model_id: 'model', family: 'keluarga', max_tokens: 'maks token', output_tokens: 'maks output', quota: 'sisa kuota', reset: 'reset', note: 'catatan', disabled_tag: 'tidak tersedia',
    playground_title: 'uji model & playground', quota_warning: 'Uji ini mengirim permintaan nyata ke Google Cloud Code dan memakai kuota akun aktif.', target_model: 'model target', prompt: 'prompt uji', consent: 'Saya paham ini permintaan nyata dan memakai kuota Antigravity.', send_test: 'kirim uji', refresh_models: '↻ segarkan katalog', result_placeholder: 'Hasil uji akan muncul di sini.', latency: 'latensi', tokens: 'token', thought: 'proses berpikir',
    activity_title: 'aktivitas dashboard', activity_note: 'Hanya permintaan yang dikirim dari dashboard ini. Bukan riwayat penuh OpenCode.', time: 'waktu', event: 'peristiwa', result: 'hasil', ok: 'berhasil', fail: 'gagal',
    settings_title: 'runtime & pengaturan', app_name: 'nama aplikasi', local_binding: 'alamat lokal', integration: 'integrasi', plugin: 'plugin', gateway: 'gateway', credential: 'kredensial',
    credential_note: 'client id, client secret, dan token diambil langsung dari paket plugin resmi. Tidak ada kredensial yang disimpan di repo ini.',
    load_error: 'gagal memuat status', no_response: 'tidak ada respons', policy_title: 'pemberitahuan google'
  },
  en: {
    overview: 'overview', accounts: 'accounts', models: 'models & quotas', playground: 'model check', activity: 'activity', settings: 'settings',
    nav_overview: 'overview', nav_accounts: 'accounts', nav_models: 'models & quotas', nav_playground: 'model check', nav_activity: 'activity', nav_settings: 'settings',
    plugin_connected: 'plugin connected', plugin_stale: 'vault unavailable', refresh: '↻ refresh', theme: '🌓 theme', language: 'ID · EN · 文',
    verification_badge: 'verification required',
    kpi_accounts: 'accounts in pool', kpi_accounts_sub: 'opencode antigravity vault',
    kpi_models: 'active models', kpi_models_sub: 'google cloud code gateway catalog',
    kpi_quota: 'lowest remaining quota', kpi_quota_sub: 'model family rate limit',
    kpi_requests: 'model checks today', kpi_requests_sub: 'real requests from this dashboard',
    verified_ok: 'account verified',
    verify_title: 'account needs Google verification',
    verify_body: 'Google asks for a one-time confirmation for this account. The confirmation itself must be completed on Google\u2019s page (sign-in + verification), but the link opens directly from this dashboard.',
    verify_open: 'open verification', verify_check: 're-check', verify_checking: 'checking…', verify_done: 'verified, no action needed',
    add_account: '+ connect account', oauth_wait: 'waiting for Google to return the account… keep this tab open.',
    rate_title: 'rate limit per model family', rate_sub: 'remaining quota per model from Google Cloud Code + Gemini CLI',
    rate_empty: 'no quota data yet. press refresh.',
    usage_title: 'model check usage', usage_sub: 'real request count per model sent from this dashboard',
    usage_empty: 'no requests yet. run a model check to fill this chart.',
    reset_in: 'resets in', reset_unknown: 'reset unknown',
    request_count: 'requests', token_count: 'tokens used', quota_notice: 'Note: Claude models share one quota bucket; Gemini CLI quota is shown per model.',
    gateway_refresh: 'sync live quotas', gateway_refreshed: 'gateway data refreshed',
    family_claude: 'claude · shared quota', family_gemini_pro: 'gemini pro · shared quota', family_gemini_flash: 'gemini flash · shared quota', family_other: 'other',
    argon_notice: 'Gemini 4 Argon appears in Google’s catalog but is marked unavailable for this account plan. The test button will not send a disabled model.',
    model_alias_note: 'Google’s legacy display name is preserved; the original gateway ID is shown below it.',
    not_verified_chat: 'The account is verified, but the gateway still rejected this request. Refresh status and try again.',
    rate_all_full: 'The gateway reports 100% because no request has been served yet. This number drops once account verification completes and model checks succeed.',
    rate_partial: 'The lowest remaining quota is shown as the safe limit for that model family.',
    accounts_summary: 'account pool summary', email: 'email', status: 'status', project: 'project', action: 'action', no_accounts: 'No accounts in the OpenCode vault yet.',
    accounts_title: 'account pool', enabled: 'active', disabled: 'disabled', tier: 'plan',
    model_catalog: 'antigravity model catalog', model_id: 'model', family: 'family', max_tokens: 'max tokens', output_tokens: 'max output', quota: 'remaining quota', reset: 'reset', note: 'note', disabled_tag: 'unavailable',
    playground_title: 'model check & playground', quota_warning: 'This test sends a real request to Google Cloud Code and consumes the active account quota.', target_model: 'target model', prompt: 'test prompt', consent: 'I understand this is a real request that consumes Antigravity quota.', send_test: 'send test', refresh_models: '↻ refresh catalog', result_placeholder: 'Test output will appear here.', latency: 'latency', tokens: 'tokens', thought: 'thinking process',
    activity_title: 'dashboard activity', activity_note: 'Only requests sent from this dashboard. Not full OpenCode history.', time: 'time', event: 'event', result: 'result', ok: 'ok', fail: 'failed',
    settings_title: 'runtime & settings', app_name: 'app name', local_binding: 'local binding', integration: 'integration', plugin: 'plugin', gateway: 'gateway', credential: 'credentials',
    credential_note: 'client id, client secret, and tokens are read from the official plugin package. No credential is stored in this repo.',
    load_error: 'failed to load status', no_response: 'no response', policy_title: 'google notice'
  },
  zh: {
    overview: '概览', accounts: '账号', models: '模型与配额', playground: '模型测试', activity: '活动记录', settings: '设置',
    nav_overview: '概览', nav_accounts: '账号', nav_models: '模型与配额', nav_playground: '模型测试', nav_activity: '活动记录', nav_settings: '设置',
    plugin_connected: '插件已连接', plugin_stale: '账户库不可用', refresh: '↻ 刷新', theme: '🌓 主题', language: 'ID · EN · 文',
    verification_badge: '需要验证',
    kpi_accounts: '账号池', kpi_accounts_sub: 'OpenCode Antigravity 账户库',
    kpi_models: '可用模型', kpi_models_sub: 'Google Cloud Code 网关目录',
    kpi_quota: '最低剩余配额', kpi_quota_sub: '模型系列速率限制',
    kpi_requests: '今日模型测试', kpi_requests_sub: '来自本面板的真实请求',
    verified_ok: '账号已验证',
    verify_title: '账号需要 Google 验证',
    verify_body: 'Google 要求对该账号进行一次确认。确认必须在 Google 页面完成（登录 + 验证），但链接可直接从本面板打开。',
    verify_open: '打开验证', verify_check: '重新检查', verify_checking: '检查中…', verify_done: '已验证，无需操作',
    add_account: '+ 连接账号', oauth_wait: '等待 Google 返回账号…请保持此标签页打开。',
    rate_title: '按模型系列的速率限制', rate_sub: '来自 Google Cloud Code + Gemini CLI 的逐模型剩余配额',
    rate_empty: '暂无配额数据，请点击刷新。',
    usage_title: '模型测试用量', usage_sub: '本面板发送的真实请求数（按模型）',
    usage_empty: '暂无请求。运行一次模型测试即可填充图表。',
    reset_in: '重置于', reset_unknown: '重置时间未知',
    request_count: '请求数', token_count: '已用令牌', quota_notice: '注意：Claude 模型共享一个配额桶；Gemini CLI 配额按模型显示。',
    gateway_refresh: '同步实时配额', gateway_refreshed: '网关数据已刷新',
    family_claude: 'claude · 共享配额', family_gemini_pro: 'gemini pro · 共享配额', family_gemini_flash: 'gemini flash · 共享配额', family_other: '其他',
    argon_notice: 'Gemini 4 Argon 虽在 Google 目录中，但对当前账号套餐标记为 unavailable。测试按钮不会发送已禁用模型。',
    model_alias_note: '保留 Google 提供的旧显示名称；原始网关 ID 显示在名称下方。',
    not_verified_chat: '账号已验证，但网关仍拒绝请求。请刷新状态后重试。',
    rate_all_full: '网关显示 100%，因为尚未处理任何请求。账号验证完成且模型测试成功后该数值才会下降。',
    rate_partial: '以最低剩余配额作为该模型系列的安全上限。',
    accounts_summary: '账户池摘要', email: '邮箱', status: '状态', project: '项目', action: '操作', no_accounts: 'OpenCode 账户库中还没有账号。',
    accounts_title: '账户池', enabled: '启用', disabled: '停用', tier: '套餐',
    model_catalog: 'Antigravity 模型目录', model_id: '模型', family: '系列', max_tokens: '最大令牌', output_tokens: '最大输出', quota: '剩余配额', reset: '重置', note: '提示', disabled_tag: '不可用',
    playground_title: '模型测试', quota_warning: '此测试会向 Google Cloud Code 发送真实请求并消耗当前账号配额。', target_model: '目标模型', prompt: '测试提示词', consent: '我了解这是真实请求并会消耗 Antigravity 配额。', send_test: '发送测试', refresh_models: '↻ 刷新目录', result_placeholder: '测试结果将在此显示。', latency: '延迟', tokens: '令牌', thought: '思考过程',
    activity_title: '面板活动', activity_note: '仅包含本面板发送的请求，不是完整 OpenCode 历史。', time: '时间', event: '事件', result: '结果', ok: '成功', fail: '失败',
    settings_title: '运行时与设置', app_name: '应用名称', local_binding: '本地监听', integration: '集成', plugin: '插件', gateway: '网关', credential: '凭证',
    credential_note: 'client id、client secret 和令牌均从官方插件包读取。本仓库不保存任何凭证。',
    load_error: '无法加载状态', no_response: '无响应', policy_title: 'Google 公告'
  }
};

function t(key) {
  const lang = document.documentElement.getAttribute('data-lang') || 'id';
  return UI_TEXT[lang]?.[key] ?? UI_TEXT.id[key] ?? key;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

function langLabel() {
  const lang = document.documentElement.getAttribute('data-lang') || 'id';
  return lang === 'id' ? 'ID · EN · 文' : lang === 'en' ? 'EN · 文 · ID' : '文 · ID · EN';
}

/* --------------------------- i18n & theme --------------------------- */

function cycleLang() {
  const current = document.documentElement.getAttribute('data-lang') || 'id';
  const next = current === 'id' ? 'en' : current === 'en' ? 'zh' : 'id';
  document.documentElement.setAttribute('data-lang', next);
  localStorage.setItem('novagravity_lang', next);
  applyTranslations();
  renderContent();
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  document.getElementById('themeBtn').textContent = t('theme');
  document.getElementById('langBtn').textContent = langLabel();
  document.getElementById('refreshBtn').textContent = t('refresh');
  document.querySelectorAll('#nav button').forEach((btn) => {
    const span = btn.querySelector('span');
    if (span) span.textContent = t(`nav_${btn.dataset.page}`);
  });
  document.getElementById('pageTitle').textContent = t(state.page);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('novagravity_theme', next);
  renderContent();
}

/* ------------------------------ data ------------------------------ */

async function getJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.error) data.error = `HTTP ${res.status}`;
  return data;
}

async function loadAll({ silent = false } = {}) {
  if (!silent) state.loading = true;
  const [status, activity] = await Promise.all([
    getJson('/api/status').catch((err) => ({ error: err.message })),
    getJson('/api/action/activity').catch(() => ({ entries: [], summary: null }))
  ]);
  state.status = status;
  state.activity = activity;
  state.verification = await getJson('/api/action/verify-status').catch((err) => ({ error: err.message }));
  state.loading = false;
  updateKpis();
  renderContent();
}

function requestBanner() {
  if (!state.verification) return '';
  if (state.verification.needsVerification) {
    return `<div class="panel verify-panel">
      <h2>${t('verify_title')}</h2>
      <p class="muted" style="margin-bottom:14px">${t('verify_body')}</p>
      <div class="row">
        <button class="btn" onclick="openVerification()">${t('verify_open')}</button>
        <button class="btn btn-muted" onclick="recheckVerification(this)">${t('verify_check')}</button>
        <span class="badge badge-warn">${escapeHtml(state.verification.message || 'VALIDATION_REQUIRED')}</span>
      </div>
      ${state.verification.paidTier ? `<p class="muted small" style="margin-top:12px">${t('tier')}: ${escapeHtml(state.verification.paidTier)}${state.verification.currentTier ? ` · ${escapeHtml(state.verification.currentTier)}` : ''}</p>` : ''}
    </div>`;
  }
  return '';
}

function noticeBanner() {
  const notices = state.status?.notices || [];
  if (!notices.length) return '';
  return `<div class="panel notice-panel">
    <h2>${t('policy_title')}</h2>
    ${notices.map((n) => `<p class="small" style="margin-bottom:8px"><b>${escapeHtml(n.title || 'Notice')}</b> — ${escapeHtml(n.text)}</p>`).join('')}
  </div>`;
}

function updateKpis() {
  const accounts = state.status?.accounts || [];
  const models = state.status?.models || [];
  const enabled = models.filter((m) => !m.disabled);
  const groups = state.status?.quotaGroups || [];
  const worst = groups.reduce((min, g) => (min === null || g.remainingFraction < min ? g.remainingFraction : min), null);
  const summary = state.activity?.summary;

  document.getElementById('kpiAccounts').textContent = String(accounts.length);
  document.getElementById('kpiModels').textContent = String(enabled.length);
  document.getElementById('kpiQuota').textContent = worst === null ? '—' : `${Math.round(worst * 100)}%`;
  document.getElementById('kpiRequests').textContent = String(summary?.total ?? 0);

  const badge = document.getElementById('gatewayStatusBadge');
  if (state.verification?.needsVerification) {
    badge.className = 'badge badge-warn';
    badge.textContent = t('verification_badge');
  } else if (state.status?.available) {
    badge.className = 'badge badge-ok';
    badge.textContent = t('plugin_connected');
  } else {
    badge.className = 'badge badge-fail';
    badge.textContent = t('plugin_stale');
  }
}

/* ----------------------------- actions ----------------------------- */

function openVerification() {
  const url = state.verification?.verificationUrl;
  if (!url) {
    alert(t('verify_done'));
    return;
  }
  window.open(url, '_blank', 'noopener');
}

async function recheckVerification(btn) {
  if (btn) btn.textContent = t('verify_checking');
  state.verification = await getJson('/api/action/verify-status?force=1');
  updateKpis();
  renderContent();
}

async function connectAccount(btn) {
  if (btn) btn.disabled = true;
  const data = await getJson('/api/action/oauth-start');
  if (data.error) {
    alert(data.error);
    if (btn) btn.disabled = false;
    return;
  }
  window.open(data.url, '_blank', 'noopener');
  const timer = setInterval(async () => {
    await loadAll({ silent: true });
    if ((state.status?.accounts || []).length > 0) clearInterval(timer);
  }, 4000);
  setTimeout(() => clearInterval(timer), 120000);
}

async function refreshCatalog(btn) {
  if (btn) btn.disabled = true;
  if (btn) btn.textContent = '…';
  const data = await getJson('/api/action/refresh-models', { method: 'POST' });
  if (btn) btn.disabled = false;
  if (btn) btn.textContent = t('refresh_models');
  if (data.error) {
    alert(data.error);
    return;
  }
  await loadAll({ silent: true });
}

async function runCheck() {
  const consent = document.getElementById('pgConsent');
  if (!consent?.checked) {
    consent?.focus();
    return;
  }
  const model = document.getElementById('pgModel').value;
  const prompt = document.getElementById('pgPrompt').value;
  const out = document.getElementById('pgOutput');
  const meta = document.getElementById('pgMeta');
  const button = document.getElementById('pgRun');
  button.disabled = true;
  out.textContent = '…';
  meta.textContent = '';

  const data = await getJson('/api/action/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ model, prompt })
  });

  button.disabled = false;
  const parts = [];
  if (data.ok) {
    parts.push(data.text || t('no_response'));
    if (data.thought) parts.push(`\n\n— ${t('thought')} —\n${data.thought}`);
  } else {
    parts.push(data.error || t('no_response'));
  }
  out.textContent = parts.join('\n');
  out.classList.toggle('is-error', !data.ok);

  if (data.usage) {
    const input = data.usage.promptTokenCount ?? data.usage.input_tokens ?? '—';
    const output = data.usage.candidatesTokenCount ?? data.usage.output_tokens ?? '—';
    meta.textContent = `${t('latency')}: ${data.ms ?? '—'} ms · ${t('tokens')}: ${input} → ${output}`;
  }

  if (data.verificationUrl) {
    state.verification = {
      ...(state.verification || {}),
      account: data.account,
      needsVerification: true,
      verificationUrl: data.verificationUrl,
      message: data.error
    };
    updateKpis();
    renderContent();
  }
  await loadAll({ silent: true });
}

/* ----------------------------- charts ----------------------------- */

function familyLabel(family) {
  const key = family === 'claude'
    ? 'family_claude'
    : family === 'gemini-pro'
      ? 'family_gemini_pro'
      : family === 'gemini-flash'
        ? 'family_gemini_flash'
        : 'family_other';
  return t(key);
}

function rateGroupLabel(group) {
  if (group.family === 'claude') return t('family_claude');
  if (group.modelId && group.displayName) return group.displayName;
  return familyLabel(group.family);
}

async function refreshRateLimits(btn) {
  if (btn) { btn.disabled = true; btn.textContent = '…'; }
  const data = await getJson('/api/action/refresh-rate-limits', { method: 'POST' });
  if (btn) { btn.disabled = false; btn.textContent = t('gateway_refresh'); }
  if (data.error) { alert(data.error); return; }
  await loadAll({ silent: true });
}

function resetText(iso) {
  if (!iso) return t('reset_unknown');
  const diff = Date.parse(iso) - Date.now();
  if (!Number.isFinite(diff)) return t('reset_unknown');
  if (diff <= 0) return t('reset_in') + ' 0m';
  const minutes = Math.round(diff / 60000);
  const hours = Math.floor(minutes / 60);
  return `${t('reset_in')} ${hours > 0 ? `${hours}j ` : ''}${minutes % 60}m`;
}

function renderRateChart() {
  const groups = state.status?.quotaGroups || [];
  const canvas = document.getElementById('rateChart');
  if (!canvas) return;
  if (!groups.length) {
    canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: t('rate_empty') }));
    return;
  }
  if (state.charts.rate) state.charts.rate.destroy();
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--text-muted').trim() || '#77707f';
  const primary = styles.getPropertyValue('--primary').trim() || '#6c4dbb';

  state.charts.rate = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: groups.map(rateGroupLabel),
      datasets: [{
        label: t('quota'),
        data: groups.map((g) => Math.round((g.remainingFraction ?? 0) * 100)),
        backgroundColor: primary,
        hoverBackgroundColor: primary,
        borderRadius: 8,
        barThickness: 26
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { beginAtZero: true, max: 100, grid: { color: 'rgba(128,128,128,0.15)' }, ticks: { color: ink, callback: (v) => `${v}%` } },
        y: { grid: { display: false }, ticks: { color: ink } }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            afterLabel: (ctx) => resetText(groups[ctx.dataIndex]?.resetTime)
          }
        }
      }
    }
  });
  const legend = document.getElementById('rateLegend');
  if (legend) {
    legend.innerHTML = groups.map((g) => `<div class="legend-row"><span>${escapeHtml(rateGroupLabel(g))} · ${t('request_count')}: ${g.modelCount}</span><span class="muted">${resetText(g.resetTime)}</span></div>`).join('');
  }
}

function renderUsageChart() {
  const summary = state.activity?.summary;
  const canvas = document.getElementById('usageChart');
  if (!canvas) return;
  if (!summary || !summary.total) {
    canvas.replaceWith(Object.assign(document.createElement('p'), { className: 'muted', textContent: t('usage_empty') }));
    return;
  }
  if (state.charts.usage) state.charts.usage.destroy();
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--text-muted').trim() || '#77707f';
  const accent = styles.getPropertyValue('--accent').trim() || '#ede7fb';
  const primary = styles.getPropertyValue('--primary').trim() || '#6c4dbb';

  const labels = summary.byModel.map((row) => row.model);
  const counts = summary.byModel.map((row) => row.count);
  const chartColors = labels.map((_, index) => index % 2 ? '#d18ac9' : primary);

  state.charts.usage = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: t('request_count'),
        data: counts,
        backgroundColor: chartColors,
        borderColor: accent,
        borderWidth: 1,
        borderRadius: 6,
        maxBarThickness: 38
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: { grid: { display: false }, ticks: { color: ink, maxRotation: 40, minRotation: 0, autoSkip: false } },
        y: { beginAtZero: true, grid: { color: 'rgba(128,128,128,0.15)' }, ticks: { color: ink, precision: 0 } }
      },
      plugins: { legend: { display: false } }
    }
  });
  const usageStats = document.querySelector('.usage-stats');
  if (usageStats) {
    usageStats.innerHTML = `<div><span class="muted small">${t('request_count')}</span><b>${summary.total}</b></div><div><span class="muted small">${t('token_count')}</span><b>${Number(summary.totalTokens || 0).toLocaleString()}</b></div><div><span class="muted small">${t('ok')}</span><b>${summary.ok}</b></div><div><span class="muted small">${t('fail')}</span><b>${summary.fail}</b></div>`;
  }
}

/* ----------------------------- render ----------------------------- */

function accountRows(accounts) {
  if (!accounts.length) return `<tr><td colspan="4" class="muted">${t('no_accounts')}</td></tr>`;
  return accounts.map((a) => `<tr>
      <td><b>${escapeHtml(a.email || 'unknown')}</b></td>
      <td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-fail'}">${a.enabled ? t('enabled') : t('disabled')}</span></td>
      <td><code>${escapeHtml(a.projectId || '—')}</code></td>
      <td><button class="btn btn-muted" onclick="recheckVerification(this)">${t('verify_check')}</button></td>
    </tr>`).join('');
}

function quotaCell(model) {
  if (model.quotaPercent === null || model.quotaPercent === undefined) {
    return `<span class="badge badge-warn">${model.disabled ? t('disabled_tag') : '—'}</span>`;
  }
  const tone = model.quotaPercent > 50 ? 'ok' : model.quotaPercent > 15 ? 'warn' : 'fail';
  return `<div class="quota-cell"><div class="quota-track"><div class="quota-fill tone-${tone}" style="width:${model.quotaPercent}%"></div></div><span>${model.quotaPercent}%</span></div>`;
}

function renderOverview() {
  const groups = state.status?.quotaGroups || [];
  const allFull = groups.length > 0 && groups.every((g) => (g.remainingFraction ?? 0) >= 0.999);
  const rateHint = groups.length
    ? `<p class="muted small" style="margin-top:10px">${allFull ? t('rate_all_full') : t('rate_partial')}</p>`
    : '';
  return `
    ${requestBanner()}
    ${noticeBanner()}
    <div class="grid-2">
      <div class="panel">
        <h2 class="with-sub"><span>${t('rate_title')}</span><div class="panel-actions"><button class="btn btn-muted small-btn" onclick="refreshCatalog(this)">${t('refresh_models')}</button><button class="btn btn-muted small-btn" onclick="refreshRateLimits(this)">${t('gateway_refresh')}</button></div></h2>
        <p class="muted small" style="margin-bottom:12px">${t('rate_sub')}</p>
        <div class="chart-wrap"><canvas id="rateChart"></canvas></div>
        <div id="rateLegend" class="legend"></div>
        <p class="muted small" style="margin-top:10px">${t('quota_notice')}</p>
        ${rateHint}
      </div>
      <div class="panel">
        <h2>${t('usage_title')}</h2>
        <p class="muted small" style="margin-bottom:12px">${t('usage_sub')}</p>
        <div class="chart-wrap"><canvas id="usageChart"></canvas></div>
        <div class="usage-stats">
          <div><span class="muted small">${t('request_count')}</span><b>${state.activity?.summary?.total ?? 0}</b></div>
          <div><span class="muted small">${t('token_count')}</span><b>${Number(state.activity?.summary?.totalTokens ?? 0).toLocaleString()}</b></div>
          <div><span class="muted small">${t('ok')}</span><b>${state.activity?.summary?.ok ?? 0}</b></div>
          <div><span class="muted small">${t('fail')}</span><b>${state.activity?.summary?.fail ?? 0}</b></div>
        </div>
      </div>
    </div>
    <div class="panel">
      <h2>${t('accounts_summary')}</h2>
      <table><thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
      <tbody>${accountRows(state.status?.accounts || [])}</tbody></table>
    </div>`;
}

function renderAccounts() {
  return `
    ${requestBanner()}
    <div class="panel">
      <h2 class="with-sub"><span>${t('accounts_title')}</span><button class="btn" onclick="connectAccount(this)">${t('add_account')}</button></h2>
      <div class="notice-panel-inline">${t('credential_note')}</div>
      <table><thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
      <tbody>${accountRows(state.status?.accounts || [])}</tbody></table>
    </div>
    <div class="panel">
      <h2>${t('tier')}</h2>
      <div class="kv">
        <div><span class="muted">${t('tier')}</span><b>${escapeHtml(state.verification?.paidTier || '—')}</b></div>
        <div><span class="muted">${t('status')}</span><b>${state.verification?.needsVerification ? 'VALIDATION_REQUIRED' : t('verified_ok')}</b></div>
        <div><span class="muted">${t('project')}</span><b>${escapeHtml(state.verification?.projectId || '—')}</b></div>
      </div>
    </div>`;
}

function renderModels() {
  const models = state.status?.models || [];
  const argon = models.find((m) => m.id === 'gemini-4-argon-disabled');
  const aliasModels = models.filter((m) => m.legacyModelId);
  const rows = models.map((m) => `<tr class="${m.disabled ? 'row-disabled' : ''}">
      <td><b>${escapeHtml(m.displayName)}</b>${m.legacyModelId ? `<span class="badge badge-warn" title="${escapeHtml(t('model_alias_note'))}">legacy id</span>` : ''}<br><code class="tiny">${escapeHtml(m.id)}</code></td>
      <td><span class="badge badge-soft">${escapeHtml(familyLabel(m.family))}</span></td>
      <td>${m.maxTokens ? Number(m.maxTokens).toLocaleString() : '—'}</td>
      <td>${m.maxOutputTokens ? Number(m.maxOutputTokens).toLocaleString() : '—'}</td>
      <td>${quotaCell(m)}</td>
      <td class="small">${m.resetTime ? resetText(m.resetTime) : '—'}</td>
      <td class="small">${m.notice ? `<span class="dot" title="${escapeHtml(m.notice)}">!</span>` : ''}</td>
    </tr>`).join('');

  return `
    ${noticeBanner()}
    ${argon ? `<div class="notice-panel-inline">${t('argon_notice')}</div>` : ''}
    ${aliasModels.length ? `<div class="notice-panel-inline">${t('model_alias_note')}</div>` : ''}
    <div class="panel">
      <h2 class="with-sub"><span>${t('model_catalog')} · ${models.filter((m) => !m.disabled).length}</span><button class="btn btn-muted small-btn" onclick="refreshCatalog(this)">${t('refresh_models')}</button></h2>
      <div class="table-scroll"><table>
        <thead><tr><th>${t('model_id')}</th><th>${t('family')}</th><th>${t('max_tokens')}</th><th>${t('output_tokens')}</th><th>${t('quota')}</th><th>${t('reset')}</th><th>${t('note')}</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="7" class="muted">${t('rate_empty')}</td></tr>`}</tbody>
      </table></div>
    </div>`;
}

function renderPlayground() {
  const allModels = state.status?.models || [];
  const models = allModels.filter((m) => !m.disabled && m.selectable !== false);
  const argon = allModels.find((m) => m.id === 'gemini-4-argon-disabled');
  return `
    ${requestBanner()}
    ${argon ? `<div class="notice-panel-inline">${t('argon_notice')}</div>` : ''}
    <div class="panel">
      <h2 class="with-sub"><span>${t('playground_title')}</span><button class="btn btn-muted small-btn" onclick="refreshCatalog(this)">${t('refresh_models')}</button></h2>
      <div class="notice-panel-inline">${t('quota_warning')}</div>
      <div class="form-col">
        <label for="pgModel">${t('target_model')}</label>
        <select id="pgModel">${models.map((m) => `<option value="${escapeHtml(m.id)}">${escapeHtml(m.displayName)} · ${escapeHtml(m.id)}</option>`).join('')}</select>
        <label for="pgPrompt">${t('prompt')}</label>
        <textarea id="pgPrompt" rows="3">Balas satu kata: OK</textarea>
        <label class="check"><input type="checkbox" id="pgConsent"> ${t('consent')}</label>
        <div><button class="btn" id="pgRun" onclick="runCheck()">${t('send_test')}</button></div>
      </div>
      <pre id="pgOutput" class="output">${t('result_placeholder')}</pre>
      <p id="pgMeta" class="muted small"></p>
    </div>`;
}

function renderActivity() {
  const entries = state.activity?.entries || [];
  const rows = entries.map((e) => `<tr>
      <td class="small">${escapeHtml(new Date(e.at).toLocaleString())}</td>
      <td>${escapeHtml(e.kind)}${e.model ? ` · <code class="tiny">${escapeHtml(e.model)}</code>` : ''}</td>
      <td><span class="badge ${e.ok ? 'badge-ok' : 'badge-fail'}">${e.ok ? t('ok') : t('fail')}</span>${e.status ? ` <span class="muted small">${e.status}</span>` : ''}</td>
      <td class="small">${e.ms !== null && e.ms !== undefined ? `${e.ms} ms` : '—'}${e.totalTokens ? `<br>${t('token_count')}: ${Number(e.totalTokens).toLocaleString()}` : ''}${e.error ? `<br><span class="muted tiny">${escapeHtml(e.error)}</span>` : ''}</td>
    </tr>`).join('');
  return `<div class="panel">
      <h2>${t('activity_title')}</h2>
      <p class="muted small" style="margin-bottom:12px">${t('activity_note')}</p>
      <div class="table-scroll"><table><thead><tr><th>${t('time')}</th><th>${t('event')}</th><th>${t('result')}</th><th>${t('latency')}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="4" class="muted">${t('usage_empty')}</td></tr>`}</tbody></table></div>
    </div>`;
}

function renderSettings() {
  return `<div class="panel">
      <h2>${t('settings_title')}</h2>
      <div class="kv">
        <div><span class="muted">${t('app_name')}</span><b>novagravity</b></div>
        <div><span class="muted">${t('local_binding')}</span><b>127.0.0.1:7155</b></div>
        <div><span class="muted">${t('integration')}</span><b>official plugin bridge</b></div>
        <div><span class="muted">${t('plugin')}</span><b>opencode-antigravity-auth</b></div>
        <div><span class="muted">${t('gateway')}</span><b>daily-cloudcode-pa.googleapis.com</b></div>
        <div><span class="muted">${t('credential')}</span><b>plugin package</b></div>
      </div>
      <p class="muted small" style="margin-top:14px">${t('credential_note')}</p>
    </div>`;
}

function renderContent() {
  const container = document.getElementById('pageContent');
  if (!container) return;

  const kpiRow = document.querySelector('.kpi-row');
  if (kpiRow) kpiRow.style.display = state.page === 'overview' ? 'grid' : 'none';

  if (state.page === 'overview') {
    container.innerHTML = renderOverview();
    renderRateChart();
    renderUsageChart();
    return;
  }
  if (state.page === 'accounts') { container.innerHTML = renderAccounts(); return; }
  if (state.page === 'models') { container.innerHTML = renderModels(); return; }
  if (state.page === 'playground') { container.innerHTML = renderPlayground(); return; }
  if (state.page === 'activity') { container.innerHTML = renderActivity(); return; }
  if (state.page === 'settings') { container.innerHTML = renderSettings(); }
}

function switchPage(page) {
  if (!PAGE_IDS.includes(page)) return;
  state.page = page;
  document.getElementById('pageTitle').textContent = t(page);
  document.querySelectorAll('#nav button').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.page === page);
  });
  renderContent();
}

applyTranslations();
loadAll();
