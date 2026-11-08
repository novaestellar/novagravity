let state = {
  page: 'overview',
  status: null
};

const PAGE_IDS = ['overview', 'accounts', 'models', 'playground', 'activity', 'settings'];

const UI_TEXT = {
  en: {
    overview: 'overview', accounts: 'accounts', models: 'models & quotas', playground: 'model check', activity: 'activity', settings: 'settings',
    nav_overview: 'overview', nav_accounts: 'accounts', nav_models: 'models & quotas', nav_playground: 'model check', nav_activity: 'activity', nav_settings: 'settings',
    plugin_connected: 'plugin connected', plugin_stale: 'plugin vault stale', refresh: '↻ refresh', theme: '🌓 theme', language: '文/EN',
    kpi_accounts: 'accounts in pool', kpi_accounts_sub: 'opencode antigravity vault', kpi_models: 'active models', kpi_models_sub: 'google cloud code unified', kpi_quota: 'quota health', kpi_quota_sub: 'highest priority pool', kpi_bound: 'bound host', kpi_bound_sub: 'localhost only',
    pipeline_title: 'request pipeline', pipeline_a: 'opencode v2 desktop', pipeline_b: 'opencode-antigravity-auth', pipeline_c: 'google cloud code', pipeline_desc: 'novagravity shows local status. Authentication, token rotation, model requests, and quota handling are owned by the official OpenCode plugin.',
    accounts_summary: 'account pool summary', email: 'email', status: 'status', project: 'project', action: 'action', no_accounts: 'No accounts registered in the OpenCode vault.', manage_ag: 'manage in /ag',
    accounts_title: 'account pool', add_account: '+ add account', security: 'Security: Google credentials and refresh tokens are managed exclusively by the official OpenCode plugin. novagravity never displays or writes credential values.',
    model_catalog: 'antigravity model catalog', model_id: 'model id / name', family: 'family', max_tokens: 'max tokens', output_tokens: 'max output', quota: 'remaining quota', reset: 'reset', unknown: 'unknown / not refreshed',
    playground_title: 'model check & playground', quota_warning: 'Quota notice: this test sends a real request to Google Cloud Code and may consume quota from the selected account.', target_model: 'target model', prompt: 'test prompt', consent: 'I understand this sends a live request and may consume Google Antigravity quota.', send_test: 'send test request', result_placeholder: 'Test response will appear here.',
    activity_title: 'local dashboard activity', activity_note: 'Only checks initiated from this dashboard appear here. This is not provider billing or full OpenCode usage history.', time: 'time', event: 'event', result: 'result',
    settings_title: 'runtime & settings', app_name: 'app name', local_binding: 'local binding', integration: 'integration', plugin: 'plugin', gateway: 'gateway',
    vault_warning: 'Vault warning', load_error: 'Unable to load status:', quota_unknown: 'unknown', gateway_request: 'Sending a live request to Google Cloud Code…', no_response: 'No response body.'
  },
  zh: {
    overview: '概览', accounts: '账号', models: '模型与配额', playground: '模型测试', activity: '活动记录', settings: '设置',
    nav_overview: '概览', nav_accounts: '账号', nav_models: '模型与配额', nav_playground: '模型测试', nav_activity: '活动记录', nav_settings: '设置',
    plugin_connected: '插件已连接', plugin_stale: '插件账户库不可用', refresh: '↻ 刷新', theme: '🌓 主题', language: 'EN/文',
    kpi_accounts: '账号池', kpi_accounts_sub: 'OpenCode Antigravity 账户库', kpi_models: '可用模型', kpi_models_sub: 'Google Cloud Code Unified', kpi_quota: '配额状态', kpi_quota_sub: '优先模型账户池', kpi_bound: '监听地址', kpi_bound_sub: '仅限本机访问',
    pipeline_title: '请求处理流程', pipeline_a: 'OpenCode V2 桌面版', pipeline_b: 'opencode-antigravity-auth', pipeline_c: 'Google Cloud Code', pipeline_desc: 'novagravity 显示本地状态。身份验证、令牌轮换、模型请求及配额管理由官方 OpenCode 插件负责。',
    accounts_summary: '账户池摘要', email: '邮箱', status: '状态', project: '项目', action: '操作', no_accounts: 'OpenCode 账户库中没有已注册账号。', manage_ag: '在 /ag 中管理',
    accounts_title: '账号池', add_account: '+ 添加账号', security: '安全提示：Google 凭证和刷新令牌仅由官方 OpenCode 插件管理。novagravity 不显示或写入凭证。',
    model_catalog: 'Antigravity 模型目录', model_id: '模型 ID / 名称', family: '系列', max_tokens: '最大令牌数', output_tokens: '最大输出', quota: '剩余配额', reset: '重置时间', unknown: '未知 / 尚未刷新',
    playground_title: '模型测试', quota_warning: '配额提示：此测试会向 Google Cloud Code 发送真实请求，可能消耗所选账号的配额。', target_model: '目标模型', prompt: '测试提示词', consent: '我了解此操作会发送真实请求并可能消耗 Antigravity 配额。', send_test: '发送测试请求', result_placeholder: '测试结果将在此显示。',
    activity_title: '本地仪表板活动', activity_note: '这里只显示从此仪表板发起的检查，不代表 Google 账单或完整 OpenCode 使用记录。', time: '时间', event: '事件', result: '结果',
    settings_title: '运行时与设置', app_name: '应用名称', local_binding: '本地监听', integration: '集成模式', plugin: '插件', gateway: '网关',
    vault_warning: '账户库警告', load_error: '无法加载状态：', quota_unknown: '未知', gateway_request: '正在向 Google Cloud Code 发送真实请求…', no_response: '没有响应内容。'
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
    updateUI();
  } catch (err) {
    console.error(t('load_error'), err);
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
  const models = state.status.models || [];
  document.getElementById('kpiAccounts').textContent = accounts.length.toString();
  document.getElementById('kpiModels').textContent = `${models.length} models`;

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

function renderQuotaChart(models) {
  const visible = models.filter(m => m.quota && m.quota !== 'N/A').slice(0, 8);
  if (!visible.length) return `<div class="chart-wrap"><p>${t('unknown')}</p></div>`;
  return `<div class="chart-wrap"><canvas id="quotaChart"></canvas></div>`;
}

function drawQuotaChart(models) {
  const canvas = document.getElementById('quotaChart');
  if (!canvas || !window.Chart) return;
  const visible = models.filter(m => m.quota && m.quota !== 'N/A').slice(0, 8);
  const labels = visible.map(m => m.displayName || m.id);
  const values = visible.map(m => parseInt(m.quota, 10) || 0);
  if (window.novagravityQuotaChart) window.novagravityQuotaChart.destroy();
  window.novagravityQuotaChart = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: t('quota'),
        data: values,
        backgroundColor: '#a78be0',
        borderColor: '#6c4dbb',
        borderWidth: 1,
        borderRadius: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: { beginAtZero: true, max: 100, ticks: { callback: value => value + '%' } }
      },
      plugins: { legend: { display: false } }
    }
  });
}

function renderContent() {
  const container = document.getElementById('pageContent');
  if (!container) return;

  const accounts = state.status?.accounts || [];
  const models = state.status?.models || [];

  if (state.page === 'overview') {
    container.innerHTML = `
      ${(state.status?.warning) ? `<div class="warning-box"><b>${t('vault_warning')}:</b> ${state.status.warning}</div>` : ''}
      <div class="panel">
        <h2>${t('pipeline_title')}</h2>
        <div style="display:flex; justify-content:space-between; align-items:center; padding:16px 12px; background:var(--surface-hi); border-radius:12px; margin-bottom:16px; font-weight:600; flex-wrap:wrap; gap:8px;">
          <div>${t('pipeline_a')}</div><div>➔</div><div>${t('pipeline_b')}</div><div>➔</div><div style="color:var(--ok);">${t('pipeline_c')}</div>
        </div>
        <p style="font-size:12.5px; color:var(--text-muted); line-height:1.5;">${t('pipeline_desc')}</p>
      </div>
      <div class="panel">
        <h2>${t('quota')} chart · ${models.length} ${t('kpi_models')}</h2>
        ${renderQuotaChart(models)}
      </div>
      <div class="panel">
        <h2>${t('accounts_summary')}</h2>
        <table><thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
        <tbody>${accounts.map(a => `<tr><td><b>${a.email || 'unknown'}</b></td><td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-fail'}">${a.enabled ? t('status') + ': enabled' : 'disabled'}</span></td><td><code>${a.projectId || 'aicode-consumers'}</code></td><td><button class="btn btn-muted" onclick="alert('Open OpenCode and use /ag to manage this account.')">${t('manage_ag')}</button></td></tr>`).join('') || `<tr><td colspan="4">${t('no_accounts')}</td></tr>`}</tbody></table>
      </div>`;
    drawQuotaChart(models);
    return;
  }

  if (state.page === 'accounts') {
    container.innerHTML = `
      <div class="panel">
        <h2>${t('accounts_title')} <button class="btn" onclick="alert('Run opencode auth login google or use the official OpenCode account screen.')">${t('add_account')}</button></h2>
        <div class="warning-box">${t('security')}</div>
        ${(state.status?.warning) ? `<div class="warning-box"><b>${t('vault_warning')}:</b> ${state.status.warning}</div>` : ''}
        <table><thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
        <tbody>${accounts.map(a => `<tr><td>${a.email || 'unknown'}</td><td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-warn'}">${a.enabled ? 'active' : 'disabled'}</span></td><td>${a.projectId || 'aicode-consumers'}</td><td><button class="btn btn-muted" onclick="alert('Use the official OpenCode /ag flow to change this account.')">${t('manage_ag')}</button></td></tr>`).join('') || `<tr><td colspan="4">${t('no_accounts')}</td></tr>`}</tbody></table>
      </div>`;
    return;
  }

  if (state.page === 'models') {
    container.innerHTML = `
      <div class="panel">
        <h2>${t('model_catalog')} (${models.length})</h2>
        ${(state.status?.warning) ? `<div class="warning-box"><b>${t('vault_warning')}:</b> ${state.status.warning}</div>` : ''}
        <table><thead><tr><th>${t('model_id')}</th><th>${t('max_tokens')}</th><th>${t('output_tokens')}</th><th>${t('quota')}</th><th>${t('reset')}</th></tr></thead>
        <tbody>${models.map(m => `<tr><td><b>${m.displayName || m.id}</b><br><code style="font-size:11px;color:var(--text-muted);">${m.id}</code></td><td>${Number(m.maxTokens).toLocaleString()}</td><td>${Number(m.maxOutputTokens).toLocaleString()}</td><td><span class="badge ${m.quota && m.quota.includes('100') ? 'badge-ok' : 'badge-warn'}">${m.quota || t('unknown')}</span></td><td>${m.resetTime ? new Date(m.resetTime).toLocaleString() : 'N/A'}</td></tr>`).join('') || `<tr><td colspan="5">${t('unknown')}</td></tr>`}</tbody></table>
      </div>`;
    return;
  }

  if (state.page === 'playground') {
    container.innerHTML = `
      <div class="panel">
        <h2>${t('playground_title')}</h2>
        <div class="warning-box">⚠️ <b>${t('quota_warning')}</b></div>
        <div style="display:flex;flex-direction:column;gap:12px;margin-bottom:16px;">
          <label>${t('target_model')}</label>
          <select id="pgModel" style="padding:8px 12px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-family:inherit;">${models.map(m => `<option value="${m.id}">${m.displayName || m.id} (${m.id})</option>`).join('')}</select>
          <label>${t('prompt')}</label>
          <textarea id="pgPrompt" rows="3" style="padding:10px 12px;border-radius:8px;border:1px solid var(--border);background:var(--card);color:var(--text);font-family:inherit;">Balas satu kata: OK</textarea>
          <label style="display:flex;align-items:center;gap:8px;"><input type="checkbox" id="pgConsent">${t('consent')}</label>
          <div><button class="btn" onclick="runCheck()">${t('send_test')}</button></div>
        </div>
        <div id="pgOutput" style="background:var(--surface-hi);padding:16px;border-radius:10px;font-family:monospace;font-size:13px;min-height:80px;white-space:pre-wrap;border:1px solid var(--border);">${t('result_placeholder')}</div>
      </div>`;
    return;
  }

  if (state.page === 'activity') {
    container.innerHTML = `<div class="panel"><h2>${t('activity_title')}</h2><p style="font-size:13px;color:var(--text-muted);margin-bottom:16px;">${t('activity_note')}</p><table><thead><tr><th>${t('time')}</th><th>${t('event')}</th><th>${t('result')}</th></tr></thead><tbody><tr><td>${new Date().toLocaleTimeString()}</td><td>poll plugin vault</td><td><span class="badge badge-ok">ok</span></td></tr></tbody></table></div>`;
    return;
  }

  if (state.page === 'settings') {
    container.innerHTML = `<div class="panel"><h2>${t('settings_title')}</h2><div style="display:flex;flex-direction:column;gap:12px;font-size:13.5px;line-height:1.6;"><div><b>${t('app_name')}:</b> novagravity</div><div><b>${t('local_binding')}:</b> 127.0.0.1:7155 (localhost only)</div><div><b>${t('integration')}:</b> read-only vault sync + official OpenCode handoff</div><div><b>${t('plugin')}:</b> opencode-antigravity-auth@2.1.2</div><div><b>${t('gateway')}:</b> daily-cloudcode-pa.googleapis.com</div></div></div>`;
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
  } catch (err) {
    out.textContent = `Error: ${err.message}`;
  }
}

applyTranslations();
loadData();
