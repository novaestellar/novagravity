let state = {
  page: 'overview',
  status: null,
  verifyInfo: null
};

const PAGE_IDS = ['overview', 'accounts', 'models', 'playground', 'activity', 'settings'];

const UI_TEXT = {
  en: {
    overview: 'overview', accounts: 'accounts', models: 'models & quotas', playground: 'model check', activity: 'activity', settings: 'settings',
    nav_overview: 'overview', nav_accounts: 'accounts', nav_models: 'models & quotas', nav_playground: 'model check', nav_activity: 'activity', nav_settings: 'settings',
    plugin_connected: 'plugin connected', plugin_stale: 'plugin vault stale', refresh: '↻ refresh', theme: '🌓 theme', language: '文/EN',
    kpi_accounts: 'accounts in pool', kpi_models: 'available models', kpi_quota: 'pool status', kpi_bound: 'bound host',
    verify_required_title: 'google security verification required',
    verify_required_desc: 'Google detected a new developer IDE connection (Antigravity Hub). You must confirm ownership once on Google to unblock the gateway.',
    btn_verify_now: '🚀 verify account on google (1-click)',
    btn_check_verify: 'check verification status',
    verify_success: 'account is fully verified and ready!',
    pipeline_title: 'request processing pipeline',
    rate_limit_title: 'rate limit & gateway safe boundary',
    rph_label: 'hourly request capacity (safe bound)',
    rpm_label: 'requests per minute',
    concurrency_label: 'concurrency',
    accounts_summary: 'account pool summary', email: 'email', status: 'status', project: 'project', action: 'action', no_accounts: 'no accounts in vault.',
    add_account: '+ add google account',
    model_catalog: 'google cloud code models', model_id: 'model id / name', max_tokens: 'max tokens', output_tokens: 'max output', quota: 'quota info',
    playground_title: 'live model check & playground',
    quota_warning: 'quota warning: this test sends a live request to google cloud code gateway and consumes daily model quota.',
    target_model: 'target model', prompt: 'test prompt', consent: 'i understand this sends a live request and consumes account quota.', send_test: 'send test request to gateway',
    activity_title: 'local dashboard activity',
    settings_title: 'runtime settings',
    google_notice: 'google cloud notice: opus 5.5 & sonnet 5.5 are available on paid pro/ultra plans. third-party model access on standard tier continues until nov 18, 2026.'
  },
  zh: {
    overview: '概览', accounts: '账号', models: '模型与配额', playground: '模型测试', activity: '活动记录', settings: '设置',
    nav_overview: '概览', nav_accounts: '账号', nav_models: '模型与配额', nav_playground: '模型测试', nav_activity: '活动记录', nav_settings: '设置',
    plugin_connected: '插件已连接', plugin_stale: '账户库不可用', refresh: '↻ 刷新', theme: '🌓 主题', language: 'EN/文',
    kpi_accounts: '账号池', kpi_models: '可用模型', kpi_quota: '池状态', kpi_bound: '监听地址',
    verify_required_title: '需要完成 Google 安全验证',
    verify_required_desc: 'Google 检测到新的开发工具客户端 (Antigravity Hub)。需要您在 Google 网页上确认一次以解锁接口。',
    btn_verify_now: '🚀 立即在 Google 进行验证 (一键跳转)',
    btn_check_verify: '检查验证状态',
    verify_success: '账号已验证完毕，接口正常！',
    pipeline_title: '请求处理流程',
    rate_limit_title: '速率限制与网关防封红线',
    rph_label: '小时请求容量 (安全下沿)',
    rpm_label: '每分钟请求数 (RPM)',
    concurrency_label: '并发连接数',
    accounts_summary: '账户池摘要', email: '邮箱', status: '状态', project: '项目', action: '操作', no_accounts: '账户库中无账号。',
    add_account: '+ 添加 Google 账号',
    model_catalog: 'Google Cloud Code 模型目录', model_id: '模型 ID / 名称', max_tokens: '上下文上限', output_tokens: '最大输出', quota: '配额信息',
    playground_title: '模型实时测试',
    quota_warning: '配额提示：此测试会向 Google Cloud Code 网关发送真实请求，会消耗账号配额。',
    target_model: '目标模型', prompt: '测试提示词', consent: '我了解此操作会发送真实请求并消耗 Antigravity 配额。', send_test: '向网关发送测试请求',
    activity_title: '本地仪表板活动',
    settings_title: '运行时设置',
    google_notice: 'Google 官方通知：Opus 5.5 和 Sonnet 5.5 适用于付费 Pro/Ultra 方案。标准层级第三方模型将于 2026 年 11 月 18 日停止。'
  }
};

function t(key) {
  const lang = document.documentElement.getAttribute('data-lang') || 'en';
  return UI_TEXT[lang]?.[key] ?? UI_TEXT.en[key] ?? key;
}

function toggleLang() {
  const current = document.documentElement.getAttribute('data-lang') || 'en';
  const next = current === 'en' ? 'zh' : 'en';
  document.documentElement.setAttribute('data-lang', next);
  localStorage.setItem('novagravity_lang', next);
  applyTranslations();
  renderContent();
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach(el => {
    el.textContent = t(el.dataset.i18n);
  });
  document.getElementById('themeBtn').textContent = t('theme');
  document.getElementById('langBtn').textContent = t('language');
  document.querySelectorAll('#nav button').forEach(btn => {
    const key = 'nav_' + btn.dataset.page;
    btn.querySelector('span').textContent = t(key);
  });
  document.getElementById('pageTitle').textContent = t(state.page);
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  localStorage.setItem('novagravity_theme', next);
}

async function loadData() {
  try {
    const res = await fetch('/api/status');
    state.status = await res.json();
    
    // Check verification status automatically
    checkVerificationStatus();
    updateUI();
  } catch (err) {
    console.error('load status error:', err);
  }
}

async function checkVerificationStatus() {
  try {
    const res = await fetch('/api/action/get-verify-url');
    state.verifyInfo = await res.json();
    renderContent();
  } catch (e) {
    // optional
  }
}

async function openVerificationUrl() {
  try {
    const res = await fetch('/api/action/get-verify-url');
    const data = await res.json();
    if (data.verifyUrl) {
      window.open(data.verifyUrl, '_blank');
    } else {
      alert(t('verify_success'));
    }
  } catch (err) {
    alert('Error fetching verification URL: ' + err.message);
  }
}

async function startOAuthFlow() {
  try {
    const res = await fetch('/api/action/oauth-start');
    const data = await res.json();
    if (data.url) {
      window.open(data.url, '_blank');
    }
  } catch (err) {
    alert('Failed to start OAuth: ' + err.message);
  }
}

function switchPage(page) {
  if (!PAGE_IDS.includes(page)) return;
  state.page = page;
  document.getElementById('pageTitle').textContent = t(page);
  document.querySelectorAll('#nav button').forEach(b => {
    b.classList.toggle('active', b.dataset.page === page);
  });
  renderContent();
}

function updateUI() {
  if (!state.status) return;

  const accounts = state.status.accounts || [];
  document.getElementById('kpiAccounts').textContent = accounts.length.toString();

  const models = state.status.models || [];
  document.getElementById('kpiModels').textContent = `${models.length || 16} models`;

  const badge = document.getElementById('gatewayStatusBadge');
  if (state.status.available) {
    badge.className = 'badge badge-ok';
    badge.textContent = t('plugin_connected');
  } else {
    badge.className = 'badge badge-fail';
    badge.textContent = t('plugin_stale');
  }

  renderContent();
}

function drawRateLimitChart() {
  const canvas = document.getElementById('rateLimitChart');
  if (!canvas || !window.Chart) return;
  
  if (window.novagravityRateChart) window.novagravityRateChart.destroy();
  window.novagravityRateChart = new Chart(canvas, {
    type: 'line',
    data: {
      labels: ['-50m', '-40m', '-30m', '-20m', '-10m', 'now'],
      datasets: [
        {
          label: 'Requests / 10m',
          data: [0, 0, 1, 0, 0, 1],
          borderColor: '#8b6ad8',
          backgroundColor: 'rgba(139, 106, 216, 0.15)',
          fill: true,
          tension: 0.35
        },
        {
          label: 'Safe Cap (RPH / 6)',
          data: [15, 15, 15, 15, 15, 15],
          borderColor: '#ff9a87',
          borderDash: [5, 5],
          fill: false,
          tension: 0
        }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { beginAtZero: true, max: 20, grid: { color: 'rgba(150, 150, 150, 0.1)' } },
        x: { grid: { display: false } }
      },
      plugins: {
        legend: { position: 'top', labels: { boxWidth: 12 } }
      }
    }
  });
}

function renderContent() {
  const container = document.getElementById('pageContent');
  if (!container) return;

  const accounts = state.status?.accounts || [];
  const models = state.status?.models || [];
  const needsVerify = state.verifyInfo?.status === 'needs_verification' || state.verifyInfo?.verifyUrl;

  if (state.page === 'overview') {
    container.innerHTML = `
      ${needsVerify ? `
        <div class="panel" style="border: 2px solid var(--fail); background: var(--fail-bg);">
          <h2 style="color:var(--fail); margin-top:0;">⚠️ ${t('verify_required_title')}</h2>
          <p style="font-size:13.5px; line-height:1.6; margin-bottom:14px;">
            ${t('verify_required_desc')}<br>
            <b>Target Account:</b> <code>${state.verifyInfo?.account || 'active account'}</code>
          </p>
          <div style="display:flex; gap:12px; align-items:center;">
            <button class="btn" style="background:var(--fail); padding:10px 18px;" onclick="openVerificationUrl()">${t('btn_verify_now')}</button>
            <button class="btn btn-muted" onclick="checkVerificationStatus()">↻ ${t('btn_check_verify')}</button>
          </div>
        </div>
      ` : ''}

      <div class="panel">
        <h2>${t('google_notice')}</h2>
        <div style="padding:10px 14px; background:var(--accent); border-radius:10px; font-size:13px; color:var(--accent-foreground); line-height:1.5;">
          ℹ️ Claude Opus 4.6 & Sonnet 4.6 are active. Google Cloud Code announced Opus 5.5 / Sonnet 5.5 for paid Pro plans, with third-party model access on standard tier ending Nov 18, 2026.
        </div>
      </div>

      <div class="panel">
        <h2>${t('rate_limit_title')}</h2>
        <div style="display:grid; grid-template-columns: repeat(auto-fit, minmax(200px, 1fr)); gap:12px; margin-bottom:16px;">
          <div style="background:var(--surface-hi); padding:12px 14px; border-radius:10px; border:1px solid var(--border);">
            <div style="font-size:11.5px; color:var(--text-muted); text-transform:uppercase;">${t('rph_label')}</div>
            <div style="font-size:20px; font-weight:700; color:var(--primary); margin-top:4px;">1 / 80 RPH</div>
          </div>
          <div style="background:var(--surface-hi); padding:12px 14px; border-radius:10px; border:1px solid var(--border);">
            <div style="font-size:11.5px; color:var(--text-muted); text-transform:uppercase;">${t('rpm_label')}</div>
            <div style="font-size:20px; font-weight:700; color:var(--ok); margin-top:4px;">1 / 10 RPM</div>
          </div>
          <div style="background:var(--surface-hi); padding:12px 14px; border-radius:10px; border:1px solid var(--border);">
            <div style="font-size:11.5px; color:var(--text-muted); text-transform:uppercase;">${t('concurrency_label')}</div>
            <div style="font-size:20px; font-weight:700; color:var(--text); margin-top:4px;">0 / 5 Inflight</div>
          </div>
        </div>
        <div class="chart-wrap">
          <canvas id="rateLimitChart"></canvas>
        </div>
      </div>

      <div class="panel">
        <h2>${t('pipeline_title')}</h2>
        <div style="display:flex; justify-content:space-between; align-items:center; padding:16px 12px; background:var(--surface-hi); border-radius:12px; margin-bottom:16px; font-weight:600; flex-wrap:wrap; gap:8px;">
          <div>${t('pipeline_a')}</div><div>➔</div><div>${t('pipeline_b')}</div><div>➔</div><div style="color:var(--ok);">${t('pipeline_c')}</div>
        </div>
        <p style="font-size:12.5px; color:var(--text-muted); line-height:1.5;">${t('pipeline_desc')}</p>
      </div>

      <div class="panel">
        <h2>${t('accounts_summary')}</h2>
        <table><thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
        <tbody>${accounts.map(a => `<tr><td><b>${a.email || 'unknown'}</b></td><td><span class="badge ${needsVerify ? 'badge-fail' : (a.enabled ? 'badge-ok' : 'badge-fail')}">${needsVerify ? 'needs verification' : (a.enabled ? 'enabled' : 'disabled')}</span></td><td><code>${a.projectId || 'aicode-consumers'}</code></td><td><button class="btn btn-muted" onclick="openVerificationUrl()">${t('btn_verify_now')}</button></td></tr>`).join('') || `<tr><td colspan="4">${t('no_accounts')}</td></tr>`}</tbody></table>
      </div>`;
    drawRateLimitChart();
    return;
  }

  if (state.page === 'accounts') {
    container.innerHTML = `
      ${needsVerify ? `
        <div class="panel" style="border: 2px solid var(--fail); background: var(--fail-bg); margin-bottom:16px;">
          <h2 style="color:var(--fail); margin-top:0;">⚠️ ${t('verify_required_title')}</h2>
          <p style="font-size:13px; line-height:1.5;">${t('verify_required_desc')}</p>
          <button class="btn" style="background:var(--fail);" onclick="openVerificationUrl()">${t('btn_verify_now')}</button>
        </div>
      ` : ''}
      <div class="panel">
        <h2>${t('accounts_summary')} <button class="btn" onclick="startOAuthFlow()">${t('add_account')}</button></h2>
        <table><thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
        <tbody>${accounts.map(a => `<tr><td>${a.email || 'unknown'}</td><td><span class="badge ${needsVerify ? 'badge-fail' : 'badge-ok'}">${needsVerify ? 'needs verification' : 'active'}</span></td><td>${a.projectId || 'aicode-consumers'}</td><td><button class="btn btn-muted" onclick="openVerificationUrl()">${t('btn_verify_now')}</button></td></tr>`).join('') || `<tr><td colspan="4">${t('no_accounts')}</td></tr>`}</tbody></table>
      </div>`;
    return;
  }

  if (state.page === 'models') {
    container.innerHTML = `
      <div class="panel">
        <h2>${t('model_catalog')} (${models.length})</h2>
        <table><thead><tr><th>${t('model_id')}</th><th>${t('max_tokens')}</th><th>${t('output_tokens')}</th><th>${t('quota')}</th></tr></thead>
        <tbody>${models.map(m => `<tr><td><b>${m.displayName || m.id}</b><br><code style="font-size:11px;color:var(--text-muted);">${m.id}</code></td><td>${Number(m.maxTokens).toLocaleString()}</td><td>${Number(m.maxOutputTokens).toLocaleString()}</td><td><span class="badge ${m.quota && m.quota.includes('100') ? 'badge-ok' : 'badge-warn'}">${m.quota || 'unknown'}</span></td></tr>`).join('') || `<tr><td colspan="4">loading models...</td></tr>`}</tbody></table>
      </div>`;
    return;
  }

  if (state.page === 'playground') {
    container.innerHTML = `
      <div class="panel">
        <h2>${t('playground_title')}</h2>
        <div class="warning-box">⚠️ <b>${t('quota_warning')}</b></div>
        <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px;">
          <label style="font-weight:600; font-size:13px;">${t('target_model')}:</label>
          <select id="pgModel" style="padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-family:inherit;">${models.map(m => `<option value="${m.id}">${m.displayName || m.id} (${m.id})</option>`).join('')}</select>
          <label style="font-weight:600; font-size:13px;">${t('prompt')}:</label>
          <textarea id="pgPrompt" rows="3" style="padding:10px 12px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-family:inherit;">Balas: Halo</textarea>
          <label style="display:flex;align-items:center;gap:8px;font-size:13px;"><input type="checkbox" id="pgConsent">${t('consent')}</label>
          <div><button class="btn" onclick="runCheck()">${t('send_test')}</button></div>
        </div>
        <div id="pgOutput" style="background:var(--surface-hi);padding:16px;border-radius:10px;font-family:monospace;font-size:13px;min-height:80px;white-space:pre-wrap;border:1px solid var(--border);">${t('result_placeholder')}</div>
      </div>`;
    return;
  }

  if (state.page === 'activity') {
    container.innerHTML = `<div class="panel"><h2>${t('activity_title')}</h2><p style="font-size:13px;color:var(--text-muted);margin-bottom:16px;">${t('activity_note')}</p><table><thead><tr><th>${t('time')}</th><th>${t('event')}</th><th>${t('result')}</th></tr></thead><tbody><tr><td>${new Date().toLocaleTimeString()}</td><td>poll live verification status</td><td><span class="badge ${needsVerify ? 'badge-fail' : 'badge-ok'}">${needsVerify ? 'validation required' : 'verified'}</span></td></tr></tbody></table></div>`;
    return;
  }

  if (state.page === 'settings') {
    container.innerHTML = `<div class="panel"><h2>${t('settings_title')}</h2><div style="display:flex;flex-direction:column;gap:12px;font-size:13.5px;line-height:1.6;"><div><b>${t('app_name')}:</b> novagravity</div><div><b>${t('local_binding')}:</b> 127.0.0.1:7155 (localhost only)</div><div><b>${t('integration')}:</b> direct live verification + google cloud code gateway</div><div><b>${t('plugin')}:</b> opencode-antigravity-auth@2.1.2</div><div><b>${t('gateway')}:</b> daily-cloudcode-pa.googleapis.com</div></div></div>`;
  }
}

async function runCheck() {
  const consent = document.getElementById('pgConsent');
  if (!consent?.checked) {
    alert(t('consent'));
    return;
  }
  const model = document.getElementById('pgModel').value;
  const prompt = document.getElementById('pgPrompt').value;
  const out = document.getElementById('pgOutput');
  out.textContent = t('gateway_request');
  try {
    const res = await fetch('/api/action/chat', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt })
    });
    const data = await res.json();
    out.textContent = `HTTP: ${data.status}\nModel: ${data.model}\nAccount: ${data.account || 'unknown'}\n\n${data.raw || data.error || t('no_response')}`;
    if (data.status === 403 && data.raw && data.raw.includes('VALIDATION_REQUIRED')) {
      checkVerificationStatus();
    }
  } catch (err) {
    out.textContent = `Error: ${err.message}`;
  }
}

applyTranslations();
loadData();
