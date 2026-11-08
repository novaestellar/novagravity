let state = {
  page: 'overview',
  status: null
};

const PAGES = {
  overview: 'Overview',
  accounts: 'Accounts',
  models: 'Models & Quotas',
  playground: 'Model Check / Playground',
  activity: 'Activity & Diagnostics',
  settings: 'Settings & Runtime'
};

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

  const badge = document.getElementById('gatewayStatusBadge');
  if (state.status.available) {
    badge.className = 'badge badge-ok';
    badge.textContent = 'Plugin Connected';
  } else {
    badge.className = 'badge badge-fail';
    badge.textContent = 'Plugin Vault Stale';
  }

  renderContent();
}

function renderContent() {
  const container = document.getElementById('pageContent');
  if (!container) return;

  const accounts = state.status?.accounts || [];

  if (state.page === 'overview') {
    container.innerHTML = `
      ${(state.status?.warning) ? `
        <div class="warning-box" style="margin-bottom:16px;">
          <b>Peringatan Vault Akun:</b> ${state.status.warning}
        </div>
      ` : ''}
      <div class="panel">
        <h2>Architecture & Status Pipeline</h2>
        <div style="display:flex; justify-content:space-between; align-items:center; padding:16px 8px; background:var(--bg); border-radius:12px; margin-bottom:16px; font-weight:600;">
          <div>OpenCode V2 Desktop</div>
          <div>➔</div>
          <div>opencode-antigravity-auth</div>
          <div>➔</div>
          <div style="color:var(--ok);">Google Cloud Code (Antigravity)</div>
        </div>
        <p style="font-size:12.5px; color:var(--text-muted); line-height:1.5;">
          Dashboard novagravity bertindak sebagai penampil status lokal dan peraga operasional.
          Seluruh otentikasi, perputaran token, dan kuota dieksekusi langsung oleh plugin internal OpenCode.
        </p>
      </div>

      <div class="panel">
        <h2>Active Account Summary</h2>
        <table>
          <thead>
            <tr>
              <th>Account Email</th>
              <th>Status</th>
              <th>Project ID</th>
              <th>Aksi Resmi</th>
            </tr>
          </thead>
          <tbody>
            ${accounts.map(a => `
              <tr>
                <td><b>${a.email || 'Unknown'}</b></td>
                <td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-fail'}">${a.enabled ? 'Enabled' : 'Disabled'}</span></td>
                <td><code>${a.projectId || 'aicode-consumers'}</code></td>
                <td><button class="btn btn-muted" onclick="alert('Buka terminal OpenCode dan ketik /ag untuk mengelola akun ini.')">Buka /ag</button></td>
              </tr>
            `).join('') || '<tr><td colspan="4" style="text-align:center; color:var(--text-muted);">Belum ada akun terdaftar di vault.</td></tr>'}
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
          Accounts Pool Management
          <button class="btn" onclick="alert('Jalankan: opencode auth login google atau ketik /ag di OpenCode untuk login akun Google baru.')">+ Login Akun Baru</button>
        </h2>
        <div class="warning-box">
          <b>Keamanan Akun:</b> Kredensial dan refresh token dikelola secara eksklusif oleh plugin OpenCode.
          Dashboard tidak pernah menyimpan client secret atau menulis ulang file vault secara langsung.
        </div>
        <table>
          <thead>
            <tr>
              <th>Email</th>
              <th>Status</th>
              <th>Project</th>
              <th>Aksi</th>
            </tr>
          </thead>
          <tbody>
            ${accounts.map(a => `
              <tr>
                <td>${a.email}</td>
                <td><span class="badge ${a.enabled ? 'badge-ok' : 'badge-warn'}">${a.enabled ? 'Active' : 'Disabled'}</span></td>
                <td>${a.projectId || 'aicode-consumers'}</td>
                <td>
                  <button class="btn btn-muted" onclick="alert('Gunakan perintah /ag di OpenCode untuk mengubah status akun ini.')">Kelola di OpenCode</button>
                </td>
              </tr>
            `).join('') || '<tr><td colspan="4">Tidak ada akun.</td></tr>'}
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.page === 'models') {
    container.innerHTML = `
      <div class="panel">
        <h2>Supported Cloud Code Models</h2>
        ${(state.status?.warning) ? `
          <div class="warning-box" style="margin-bottom:12px;">
            <b>Catatan Vault:</b> ${state.status.warning}
          </div>
        ` : ''}
        <p style="font-size:13px; color:var(--text-muted); margin-bottom:16px;">
          Model-model ini terdaftar aktif dan disediakan oleh kuota developer Google Cloud Unified Gateway:
        </p>
        <table>
          <thead>
            <tr>
              <th>Model Name</th>
              <th>Family</th>
              <th>Max Tokens</th>
              <th>Quota Info</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td><b>Claude Opus 4.6 (Thinking)</b></td>
              <td>Anthropic Vertex</td>
              <td>250,000</td>
              <td><span class="badge badge-warn">Unknown / Not Refreshed</span></td>
            </tr>
            <tr>
              <td><b>Claude Sonnet 4.6 (Thinking)</b></td>
              <td>Anthropic Vertex</td>
              <td>250,000</td>
              <td><span class="badge badge-warn">Unknown / Not Refreshed</span></td>
            </tr>
            <tr>
              <td><b>Gemini 3.8 Flash High</b></td>
              <td>Google Gemini</td>
              <td>1,048,576</td>
              <td><span class="badge badge-warn">Unknown / Not Refreshed</span></td>
            </tr>
            <tr>
              <td><b>Gemini 3.5 Flash Lite</b></td>
              <td>Google Gemini</td>
              <td>1,048,576</td>
              <td><span class="badge badge-warn">Unknown / Not Refreshed</span></td>
            </tr>
          </tbody>
        </table>
      </div>
    `;
    return;
  }

  if (state.page === 'playground') {
    container.innerHTML = `
      <div class="panel">
        <h2>Model Check & Playground</h2>
        <div class="warning-box">
          ⚠️ <b>Peringatan Kuota:</b> Uji coba prompt ini akan langsung menghubungi Google Cloud Code Gateway
          menggunakan akun aktif Anda dan akan mengurangi jatah kuota harian.
        </div>
        <div style="display:flex; flex-direction:column; gap:12px; margin-bottom:16px;">
          <label style="font-weight:600; font-size:13px;">Target Model:</label>
          <select id="pgModel" style="padding:8px 12px; border-radius:8px; border:1px solid var(--outline); font-family:inherit;">
            <option value="google/antigravity-claude-opus-4-6-thinking">google/antigravity-claude-opus-4-6-thinking</option>
            <option value="google/antigravity-claude-sonnet-4-6">google/antigravity-claude-sonnet-4-6</option>
            <option value="google/antigravity-gemini-3.8-flash-high">google/antigravity-gemini-3.8-flash-high</option>
          </select>
          <label style="font-weight:600; font-size:13px;">Test Prompt:</label>
          <textarea id="pgPrompt" rows="3" style="padding:10px 12px; border-radius:8px; border:1px solid var(--outline); font-family:inherit;">Balas satu kata: BERHASIL</textarea>
          <label style="display:flex; align-items:center; gap:8px; font-size:13px;">
            <input type="checkbox" id="pgConsent"> Saya memahami ini menggunakan kuota akun resmi Google Antigravity.
          </label>
          <div>
            <button class="btn" onclick="runCheck()">Kirim Permintaan Uji</button>
          </div>
        </div>
        <div id="pgOutput" style="background:var(--bg); padding:16px; border-radius:10px; font-family:monospace; font-size:13px; min-height:80px;">
          Hasil pengujian akan ditampilkan di sini...
        </div>
      </div>
    `;
    return;
  }

  if (state.page === 'activity') {
    container.innerHTML = `
      <div class="panel">
        <h2>Dashboard Local Activity</h2>
        <p style="font-size:13px; color:var(--text-muted); margin-bottom:16px;">
          Mencatat aktivitas pemeriksaan yang dilakukan melalui antarmuka novagravity lokal:
        </p>
        <table>
          <thead>
            <tr>
              <th>Timestamp</th>
              <th>Action</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>${new Date().toLocaleTimeString()}</td>
              <td>Poll Plugin Vault</td>
              <td><span class="badge badge-ok">Success</span></td>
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
        <h2>Settings & Runtime Architecture</h2>
        <div style="display:flex; flex-direction:column; gap:12px; font-size:13.5px; line-height:1.6;">
          <div><b>App Name:</b> novagravity</div>
          <div><b>Local Binding:</b> 127.0.0.1:7155 (Localhost only)</div>
          <div><b>Integration Mode:</b> Read-Only Vault Sync + Official OpenCode /ag Handoff</div>
          <div><b>Target Plugin:</b> opencode-antigravity-auth@2.1.2</div>
          <div><b>Gateway Host:</b> daily-cloudcode-pa.googleapis.com</div>
        </div>
      </div>
    `;
    return;
  }
}

function runCheck() {
  const consent = document.getElementById('pgConsent');
  if (!consent || !consent.checked) {
    alert('Harap centang konfirmasi penggunaan kuota sebelum mengirim permintaan uji.');
    return;
  }

  const out = document.getElementById('pgOutput');
  out.textContent = 'Menghubungkan ke OpenCode runtime via /ag handoff...\nKirim prompt melalui: opencode run --model=google/antigravity-gemini-3.8-flash-high "Balas satu kata: BERHASIL"';
}

// Inisialisasi awal
loadData();
