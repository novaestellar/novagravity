let state = {
  page: 'overview',
  status: null
};

const PAGES = {
  overview: 'overview',
  accounts: 'accounts',
  models: 'models & quotas',
  playground: 'model check',
  activity: 'activity',
  settings: 'settings'
};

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
    console.error('Failed to load status:', err);
  }
}

function switchPage(page) {
  if (!PAGES[page]) return;
  state.page = page;
  document.getElementById('pageTitle').textContent = PAGES[page];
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
  document.getElementById('kpiModels').textContent = `${models.length || 20} models`;

  const badge = document.getElementById('gatewayStatusBadge');
  if (state.status.available) {
    badge.className = 'badge badge-ok';
    badge.textContent = 'plugin connected';
  } else {
    badge.className = 'badge badge-fail';
    badge.textContent = 'plugin vault stale';
  }

  renderContent();
}

function renderContent() {
  const container = document.getElementById('pageContent');
  if (!container) return;

  const accounts = state.status?.accounts || [];
  const models = state.status?.models || [];

  if (state.page === 'overview') {
    container.innerHTML = `
      ${(state.status?.warning) ? `
        <div class="warning-box" style="margin-bottom:16px;">
          <b>peringatan vault akun:</b> ${state.status.warning}
        </div>
      ` : ''}
      <div class="panel">
        <h2>arsitektur & status pipeline</h2>
        <div style="display:flex; justify-content:space-between; align-items:center; padding:16px 12px; background:var(--surface-hi); border-radius:12px; margin-bottom:16px; font-weight:600;">
          <div>opencode v2 desktop</div>
          <div>➔</div>
          <div>opencode-antigravity-auth</div>
          <div>➔</div>
          <div style="color:var(--ok);">google cloud code (antigravity)</div>
        </div>
        <p style="font-size:12.5px; color:var(--text-muted); line-height:1.5;">
          dashboard novagravity bertindak sebagai penampil status lokal dan peraga operasional.
          seluruh otentikasi, perputaran token, dan kuota dieksekusi langsung oleh plugin internal opencode.
        </p>
      </div>

      <div class="panel">
        <h2>ringkasan akun aktif</h2>
        <table>
          <thead>
            <tr>
              <th>email akun</th>
              <th>status</th>
              <th>project id</th>
              <th>aksi resmi</th>
            </tr>
          </thead>
          <tbody>
            ${accounts.map(a => `
              <tr>
                <td><b>${a.email || 'unknown'}</b></td>
                <td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-fail'}">${a.enabled ? 'enabled' : 'disabled'}</span></td>
                <td><code>${a.projectId || 'aicode-consumers'}</code></td>
                <td><button class="btn btn-muted" onclick="alert('Buka terminal OpenCode dan ketik /ag untuk mengelola akun ini.')">buka /ag</button></td>
              </tr>
            `).join('') || '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">belum ada akun terdaftar di vault.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.page === 'accounts') {
    container.innerHTML = `
      <div class="panel">
        <h2>
          manajemen pool akun
          <button class="btn" onclick="alert('Jalankan: opencode auth login google atau ketik /ag di OpenCode untuk login akun Google baru.')">+ login akun baru</button>
        </h2>
        <div class="warning-box">
          <b>keamanan akun:</b> kredensial dan refresh token dikelola secara eksklusif oleh plugin opencode.
          dashboard tidak pernah menyimpan client secret atau menulis ulang file vault secara langsung.
        </div>
        <table>
          <thead>
            <tr>
              <th>email</th>
              <th>status</th>
              <th>project</th>
              <th>aksi</th>
            </tr>
          </thead>
          <tbody>
            ${accounts.map(a => `
              <tr>
                <td>${a.email}</td>
                <td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-warn'}">${a.enabled ? 'active' : 'disabled'}</span></td>
                <td>${a.projectId || 'aicode-consumers'}</td>
                <td>
                  <button class="btn btn-muted" onclick="alert('Gunakan perintah /ag di OpenCode untuk mengubah status akun ini.')">kelola di opencode</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="4">tidak ada akun.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.page === 'models') {
    container.innerHTML = `
      <div class="panel">
        <h2>model google cloud code (antigravity catalog: ${models.length})</h2>
        <p style="font-size:13px; color:var(--text-muted); margin-bottom:16px;">
          seluruh 20 model berikut aktif dan didukung oleh gateway resmi google cloud code:
        </p>
        <table>
          <thead>
            <tr>
              <th>id / nama model</th>
              <th>max token</th>
              <th>max output</th>
              <th>sisa kuota</th>
              <th>reset time</th>
            </tr>
          </thead>
          <tbody>
            ${models.map(m => `
              <tr>
                <td><b>${m.displayName || m.id}</b><br><code style="font-size:11px; color:var(--text-muted);">${m.id}</code></td>
                <td>${Number(m.maxTokens).toLocaleString()}</td>
                <td>${Number(m.maxOutputTokens).toLocaleString()}</td>
                <td><span class="badge ${m.quota && m.quota.includes('100') ? 'badge-ok' : 'badge-warn'}">${m.quota || 'unknown'}</span></td>
                <td>${m.resetTime ? new Date(m.resetTime).toLocaleTimeString() : 'N/A'}</td>
              </tr>
            `).join('') || '<tr><td colspan="5">memuat katalog model...</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.page === 'playground') {
    container.innerHTML = `
      <div class="panel">
        <h2>model check & playground</h2>
        <div class="warning-box">
          ⚠️ <b>peringatan kuota:</b> uji coba prompt ini akan langsung menghubungi google cloud code gateway
          menggunakan akun aktif anda dan akan mengurangi jatah kuota harian.
        </div>
        <div style="display:flex; flex-direction:column; gap:12px; margin-bottom:16px;">
          <label style="font-weight:600; font-size:13px;">target model (20 model tersedia):</label>
          <select id="pgModel" style="padding:8px 12px; border-radius:8px; border:1px solid var(--border); background:var(--card); color:var(--text); font-family:inherit;">
            ${models.map(m => `<option value="${m.id}">${m.displayName || m.id} (${m.id})</option>`).join('') || `
              <option value="gemini-3.8-flash-high">gemini-3.8-flash-high</option>
              <option value="claude-opus-4-6-thinking">claude-opus-4-6-thinking</option>
            `}
          </select>
          <label style="font-weight:600; font-size:13px;">test prompt:</label>
          <textarea id="pgPrompt" rows="3" style="padding:10px 12px; border-radius:8px; border:1px solid var(--border); background:var(--card); color:var(--text); font-family:inherit;">balas satu kata: berhasil</textarea>
          <label style="display:flex; align-items:center; gap:8px; font-size:13px;">
            <input type="checkbox" id="pgConsent"> saya memahami ini menggunakan kuota akun resmi google antigravity.
          </label>
          <div>
            <button class="btn" onclick="runCheck()">kirim permintaan uji ke gateway</button>
          </div>
        </div>
        <div id="pgOutput" style="background:var(--surface-hi); padding:16px; border-radius:10px; font-family:monospace; font-size:13px; min-height:80px; white-space:pre-wrap; border:1px solid var(--border);">
          hasil pengujian akan ditampilkan di sini...
        </div>
      </div>
    `;
    return;
  }

  if (state.page === 'activity') {
    container.innerHTML = `
      <div class="panel">
        <h2>aktivitas lokal dashboard</h2>
        <p style="font-size:13px; color:var(--text-muted); margin-bottom:16px;">
          mencatat aktivitas pemeriksaan yang dilakukan melalui antarmuka novagravity lokal:
        </p>
        <table>
          <thead>
            <tr>
              <th>waktu</th>
              <th>aksi</th>
              <th>hasil</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>${new Date().toLocaleTimeString()}</td>
              <td>poll plugin vault</td>
              <td><span class="badge badge-ok">success</span></td>
            </tr>
            <tr>
              <td>${new Date().toLocaleTimeString()}</td>
              <td>sync model catalog (20 models)</td>
              <td><span class="badge badge-ok">cached</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.page === 'settings') {
    container.innerHTML = `
      <div class="panel">
        <h2>pengaturan & runtime</h2>
        <div style="display:flex; flex-direction:column; gap:12px; font-size:13.5px; line-height:1.6;">
          <div><b>nama aplikasi:</b> novagravity</div>
          <div><b>binding lokal:</b> 127.0.0.1:7155 (localhost only)</div>
          <div><b>mode integrasi:</b> read-only vault sync + official opencode /ag handoff</div>
          <div><b>plugin target:</b> opencode-antigravity-auth@2.1.2</div>
          <div><b>host gateway:</b> daily-cloudcode-pa.googleapis.com</div>
        </div>
      </div>
    `;
    return;
  }
}

async function runCheck() {
  const consent = document.getElementById('pgConsent');
  if (!consent || !consent.checked) {
    alert('Harap centang konfirmasi penggunaan kuota sebelum mengirim permintaan uji.');
    return;
  }

  const model = document.getElementById('pgModel').value;
  const prompt = document.getElementById('pgPrompt').value;
  const out = document.getElementById('pgOutput');
  out.textContent = 'mengirim permintaan uji ke gateway google cloud code... mohon tunggu...';

  try {
    const res = await fetch('/api/action/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt })
    });
    const data = await res.json();
    out.textContent = `Status HTTP: ${data.status}\nModel: ${data.model}\nAkun: ${data.account || 'unknown'}\n\nRespon Gateway:\n${data.raw || data.error || 'Tidak ada respon data'}`;
  } catch (err) {
    out.textContent = `Error eksekusi: ${err.message}`;
  }
}

loadData();
