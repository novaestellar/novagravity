/* novagravity dashboard — authentic NovaMini UI over the official OpenCode Antigravity plugin */

const state = {
  page: 'overview',
  status: null,
  verification: null,
  activity: null,
  settings: null,
  chat: [],
  loading: false,
  // The swap daemon's state: which account is active, how much quota each
  // has left, and when it last moved.
  swapStatus: null,
  // The agent session pool: how many conversations keep a live agent.
  agentPool: null,
  // How a quota runs out: the AI credits, and the daemon's account
  // switching. Both are files the official tooling owns.
  quotaPolicy: null,
  // The credit balance of the account the CLI is signed in to. It is read
  // through the CLI, so it is fetched on its own rather than with the
  // rest: it takes a couple of seconds and the rest does not.
  creditBalance: null,
  // The balance of every account. Reading them moves the daemon, so they
  // are only fetched when the owner asks for them.
  creditBalances: null,
  // Who is serving now, and who takes over. Read from the daemon, so it
  // is fetched with the rest.
  rotationState: null,
  // Whether the daemon is due to move, and whether it just moved. This is
  // polled, so it can say so without the page being looked at.
  rotationNotice: null,
  charts: { rate: null, usage: null, weekly: null, mix: null, daily: null }
};

const PAGE_IDS = ['overview', 'accounts', 'models', 'playground', 'activity', 'settings'];

const UI_TEXT = {
  en: {
    overview: 'overview', accounts: 'accounts', models: 'models & quotas', playground: 'model check', activity: 'activity', settings: 'settings',
    nav_overview: 'overview', nav_accounts: 'accounts', nav_models: 'models & quotas', nav_playground: 'model check', nav_activity: 'activity', nav_settings: 'settings',
    plugin_connected: 'plugin connected', plugin_stale: 'vault unavailable', refresh: 'Refresh', theme: 'Theme', language: 'EN / 中文',
    verification_badge: 'verification required',
    kpi_accounts: 'accounts in pool', kpi_accounts_sub: 'opencode antigravity vault',
    kpi_models: 'active models', kpi_models_sub: 'google cloud code gateway catalog',
    kpi_quota: 'lowest remaining quota', kpi_quota_sub: 'model family rate limit',
    kpi_requests: 'model checks today', kpi_requests_sub: 'real requests from this dashboard',
    verified_ok: 'account verified',
    verify_title: 'Account requires Google Verification',
    verify_body: 'Google requires a one-time verification confirmation for this account. Complete verification on Google\'s page, then return and re-check.',
    verify_open: 'Open Verification', verify_check: 'Re-check Status', verify_checking: 'Checking…', verify_done: 'Verified, no action required.',
    add_account: '+ Connect Account',
    add_modal_title: 'Connect Google Antigravity Account',
    add_modal_step1: '1. Click "Authorize with Google" to open the Google OAuth grant.',
    add_modal_step2: '2. If the browser redirects to localhost:51121 and shows "This site can\'t be reached" (common on Windows due to reserved port range), copy the entire redirected URL from the browser address bar and paste it below:',
    add_modal_btn: 'Authorize with Google',
    add_modal_paste_placeholder: 'Paste full callback URL (e.g. http://localhost:51121/oauth-callback?code=...)',
    add_modal_exchange_btn: 'Complete Connection',
    add_modal_close: 'Close',
    add_modal_success: 'Account connected successfully!',
    rate_title: 'Quota', rate_sub: 'Remaining quota from Google Cloud Code',
    rate_account_sub: 'Snapshot for', rate_account_unknown: 'unknown account', rate_generated_at: 'snapshot taken',
    rate_empty: 'No 5-hour quota data available. Click refresh.',
    quota_5h_label: '5-hour remaining', quota_weekly_label: 'Weekly remaining',
    quota_no_weekly: 'Weekly quota unavailable for this account.', quota_full_summary: 'All {count} model groups are at 100% remaining',
    quota_full_detail: '5-hour quota is currently unused for this account.', quota_show_models: 'Show model breakdown',
    quota_5h_caption: 'Remaining quota · 5-hour window', quota_5h_full: 'All model groups have full remaining quota', quota_5h_mixed: 'Model-level remaining quota', quota_remaining: 'remaining', quota_reset_short: 'Reset', quota_weekly_caption: 'Remaining quota · weekly window', quota_lowest: 'Lowest', quota_5h_axis: '5-hour quota remaining', quota_weekly_axis: 'Weekly quota remaining',
    quota_chart_reset: 'Next reset',
    weekly_title: 'Weekly quota', weekly_sub: 'Account-tier usage windows reported by Google',
    weekly_empty: 'Weekly quota is unavailable for this account.',
    chat_title: 'Live Chat', chat_sub: 'Send one request through the OpenAI-compatible gateway',
    chat_send: 'Send message', chat_placeholder: 'Write a message…', chat_clear: 'Clear conversation',
    chat_empty: 'No checks in this session yet.', chat_you: 'you', chat_running: 'waiting for the gateway…',
    quota_detail_title: 'Quota details', quota_detail_sub: 'Per-model and shared quota windows', models_count: 'models',
    notices_show: 'Show notices', notices_hide: 'Hide notices',
    rate_all_full: 'Google reports 100% remaining in this snapshot. This is remaining quota, not usage.',
    rate_partial: 'The bars show remaining quota. Reset times are shown below each bar.',
    weekly_full: 'Weekly window is untouched in this snapshot (remaining, not usage).',
    weekly_gemini: 'Gemini weekly', weekly_third_party: 'Claude & GPT weekly',
    usage_title: 'Requests by Model', usage_sub: 'Real dashboard requests per model, most used first',
    usage_empty: 'No requests yet. Run a model check to populate this chart.',
    mix_title: 'Request Mix by Model Family', mix_sub: 'Share of real dashboard requests per family',
    mix_empty: 'No requests recorded yet.',
    daily_title: 'Requests per Day', daily_sub: 'Successful and failed dashboard requests per day',
    daily_empty: 'No daily history recorded yet.',
    daily_ok: 'succeeded', daily_fail: 'failed', family_share: 'share',
    reset_in: 'resets in', reset_unknown: 'reset unknown',
    request_count: 'requests', token_count: 'tokens used', quota_notice: 'Note: Claude models share a unified Pro quota pool; Gemini CLI quota is tracked per model.',
    gateway_refresh: 'Sync Live Quotas', gateway_refreshed: 'Gateway data refreshed successfully',
    family_claude: 'claude · shared quota', family_gemini_pro: 'gemini pro · shared quota', family_gemini_flash: 'gemini flash · shared quota', family_other: 'other',
    argon_notice: 'Gemini 4 Argon is listed in Google\'s catalog but marked unavailable for standard Pro plan tiers. Test queries to Argon return 404.',
    model_alias_note: 'Legacy Google model aliases are preserved; canonical gateway route IDs are shown below each title.',
    probe_accounts: 'Probe Accounts', probe_running: 'Probing...',
    egress_ip: 'egress IP', egress_measure: 'Measure Egress IPs', egress_measuring: 'Measuring...',
    egress_never: 'not measured', egress_shared: 'shared IP', egress_host: 'host', egress_via_proxy: 'via proxy',
    egress_duplicates_title: 'Accounts sharing an egress IP',
    egress_duplicates_note: 'Accounts on one address can be correlated by Google. Give them separate proxies to separate their traffic.',
    egress_no_duplicates: 'No two accounts share an egress IP.',
    egress_proxy_title: 'Egress Proxy',
    egress_proxy_sub: 'How each account reaches Google, and therefore which exit address it uses.',
    egress_proxy_source: 'proxy source',
    egress_proxy_url: 'proxy address',
    egress_source_sticky: 'Sticky session per account',
    egress_source_rotating: 'Shared rotating proxy',
    egress_source_per_account: 'Per-account proxy',
    egress_hint_sticky: 'Each account gets its own session key, so the proxy pins a separate exit address per account. The proxy must be a sticky listener that honours X-NP-Session.',
    egress_hint_rotating: 'Every account shares one rotating proxy. The address changes on every request, so no account can be told apart from another.',
    egress_hint_per_account: 'Each account uses the proxy configured for it. An account without one falls back to the shared proxy.',
    egress_active_source: 'proxy source',
    client_identity_title: 'Outbound client identity',
    client_identity_checked: 'last checked',
    client_identity_never: 'not checked yet',
    client_identity_refresh: 'Check for a newer release',
    egress_check_proxy: 'Check proxy', egress_checking_proxy: 'checking...',
    egress_proxy_ready: 'proxy reachable', egress_proxy_unreachable: 'proxy unreachable',
    egress_routing_label: 'Route model traffic through the proxy',
    egress_routing_on: 'On: model requests leave through the account proxy. This adds a network hop, so answers are slower.',
    egress_routing_off: 'Off: model requests go out directly. This is faster, and every account shares one exit address.',
    egress_routing_state: 'traffic routing',
    quota_synced: 'Quota synced', quota_stale: 'Quota stale', quota_never: 'Quota never synced',
    accounts_summary: 'Account Pool Summary', email: 'email', status: 'status', project: 'project', action: 'action', no_accounts: 'No accounts registered in OpenCode vault.',
    accounts_title: 'Account Pool', enabled: 'active', disabled: 'disabled', tier: 'plan', set_active: 'Set Active', active_badge: 'Active Primary',
    subscription: 'Subscription', subscription_paid: 'Paid', subscription_trial: 'Trial', subscription_free: 'Free', subscription_unknown: 'Unchecked',
    status_check_btn: 'Check Account Status', status_check_note: 'Reads Google metadata only. It spends no quota and sends no model request.',
    status_check_result: 'Checked {n} accounts: {ok} ok, {verify} need verification, {suspended} suspended.',
    status_suspended_badge: 'Suspended', status_verify_badge: 'Needs Verification',
    swap_title: 'Account Pool (live)', swap_refresh: 'Refresh', swap_note: 'Live quota and eligibility, read from the swap daemon that owns the rotation. It is the same state the request path uses.',
    swap_active_label: 'Daemon account', swap_active: 'Active', swap_eligible: 'Eligible',
    swap_quota: 'Quota left', swap_quota_unknown: 'unknown', swap_paid_accounts: 'paid accounts', swap_trial_accounts: 'trial accounts',
    swap_no_accounts: 'The daemon knows no accounts.', swap_unavailable: 'The swap daemon is not running, so the live quota is unavailable. The accounts above still work.',
    swap_log_title: 'Swap log', swap_log_time: 'When', swap_log_kind: 'Action', swap_no_events: 'No swap has been recorded yet.',
    quota_policy_title: 'When a quota runs out',
    quota_policy_note: 'Two ways to handle it. Spending the AI credits keeps the request on the same account, which is the supported way to get more capacity out of one plan. Moving to another account cycles your accounts to expand a usage limit, which the Antigravity terms do not allow, so it is off.',
    quota_policy_credits: 'Use AI credits when the quota runs out',
    quota_policy_credits_note: 'The credits are bought on the account itself. The flag only tells the official CLI to spend them once the plan quota is used up.',
    quota_policy_balance: 'Credit balance',
    quota_policy_balance_account: 'on',
    quota_policy_balance_none: 'no credits on this account',
    quota_policy_balance_error: 'could not be read',
    quota_policy_balances_title: 'Credit balance per account',
    quota_policy_balances_note: 'The balance is not in the quota report. It is read from the official CLI, one account at a time, and the account the daemon started on is put back afterwards. The result is kept for fifteen minutes, so the daemon is not moved on every visit.',
    quota_policy_balances_refresh: 'Read every balance now',
    quota_policy_balances_reading: 'Reading the balances. The daemon moves to each account in turn, so this takes a moment.',
    quota_policy_balances_read: 'read',
    quota_policy_balances_cached: 'cached',
    quota_policy_balances_restored: 'The daemon is back on',
    quota_policy_balances_none: 'no credits',
    quota_policy_balances_failed: 'could not be read',
    rotation_title: 'Who is serving now',
    rotation_note: 'The daemon moves between accounts on its own. This shows the account that is serving, how far it is from the line where the daemon moves, and which account it would move to.',
    rotation_serving: 'Serving now',
    rotation_standby: 'Takes over at',
    rotation_none: 'no account qualifies',
    rotation_switch_at: 'The daemon moves at',
    rotation_gap: 'left before the move',
    rotation_due: 'the move is due now',
    rotation_due_none: 'no move is due',
    rotation_keyring_stuck: 'Rotation frozen by a pinned session',
    rotation_candidates: 'In the order the daemon considers them',
    rotation_off: 'Automatic switching is off.',
    rotation_recent: 'Recent moves',
    quota_policy_remaining: 'remaining',
    rotation_notice_due_title: 'A switch is due',
    rotation_notice_due_body: 'The account that is serving is below the line where the daemon moves, so it should move on the next turn.',
    rotation_notice_moved_title: 'The account changed',
    rotation_notice_moved_body: 'The daemon moved to another account.',
    rotation_notice_active: 'Serving',
    rotation_notice_standby: 'Next',
    rotation_notice_checking: 'Checking',
    quota_policy_autoswap: 'Let the daemon switch accounts when the quota runs out',
    quota_policy_autoswap_note: 'Automatic switching moves to another account to keep working. Off, the request stays on the account and the credits cover the gap.',
    quota_policy_enabled: 'on', quota_policy_disabled: 'off',
    quota_policy_save: 'Save', quota_policy_saved: 'Policy saved.',
    quota_policy_pending: 'The daemon reads its policy at start up. Restart it to apply the change.',
    quota_policy_file: 'Settings file',
    account_quota_title: 'Quota per account',
    account_quota_note: 'Read from the swap daemon, which polls every account. No request is sent to refresh this.',
    account_quota_refresh: 'Refresh every account',
    account_quota_refreshed: 'Quota refreshed for every account',
    account_quota_refresh_failed: 'The refresh was refused',
    account_quota_window: 'Window', account_quota_remaining: 'Left', account_quota_reset: 'Resets',
    account_quota_no_pools: 'no quota reported',
    served_by: 'Served by',
    remove: 'Remove', remove_confirm: 'Remove this account from the OpenCode vault? A backup of the vault file is written first.',
    model_catalog: 'Antigravity Model Catalog', model_id: 'model', family: 'family', max_tokens: 'max tokens', output_tokens: 'max output', quota: 'remaining quota', reset: 'reset', note: 'note', disabled_tag: 'unavailable',
    playground_title: 'Model Check & Playground', quota_warning: 'Quota Notice: This test sends a live request to Google Cloud Code and consumes quota from the selected account.', playground_pacing_note: 'Requests are paced: one per second per account, 30 per minute. A second request sent right away waits instead of being dropped.', target_model: 'target model', prompt: 'test prompt', consent: 'I understand this sends a live request and consumes Antigravity quota.', send_test: 'Send Test Request', refresh_models: '↻ Refresh Catalog', result_placeholder: 'Test response will appear here.', latency: 'latency', tokens: 'tokens', thought: 'thinking process',
    activity_title: 'Dashboard Request Audit', activity_note: 'Real requests executed through this dashboard interface.', time: 'time', event: 'event', result: 'result', ok: 'success', fail: 'failed',
    account: 'account', attempts: 'attempts',
    activity_upstream_total: 'upstream calls', activity_accounts_used: 'accounts used', activity_rotated: 'rotated',
    settings_title: 'Runtime Configuration & Preferences', app_name: 'App Name', local_binding: 'Local Binding', integration: 'Integration', plugin: 'Plugin Package', gateway: 'Gateway Host',
    agent_pool_title: 'Agent Session Pool', agent_pool_note: 'A live conversation keeps its agent process, so the next turn does not pay for the start-up again.', agent_pool_sessions: 'live sessions', agent_pool_max: 'session limit', agent_pool_idle: 'idle drop',
    settings_primary_acc: 'Primary Active Account', settings_default_model: 'Default Playground Model', settings_temp: 'Generation Temperature', settings_max_tokens: 'Max Output Tokens',
    settings_budget_title: 'Outbound Request Budget',
    settings_budget_note: 'Every route that talks to Google spends this budget. A request over budget waits instead of being dropped, so a tight limit shows up as latency, not as a failure.',
    settings_budget_per_account: 'Per account', settings_budget_min_gap: 'Minimum gap', settings_budget_pool: 'Whole pool', settings_budget_per_minute: 'requests per minute',
    settings_rot_strat: 'Rotation Algorithm', settings_sched_mode: 'Rate-Limit Scheduling Mode',
    settings_sched_balance: 'Balance (Switch immediately on rate limit - Recommended for multi-account)',
    settings_sched_cache: 'Cache-First (Wait for same account to recover)',
    settings_sched_perf: 'Performance-First (Round-robin across all accounts)',
    settings_soft_quota: 'Soft Quota Threshold (100% = Use Full Quota)',
    settings_switch_first: 'Switch to next account immediately on first rate limit',
    settings_save_btn: 'Save Settings', settings_saved: 'Settings saved successfully! OpenCode configuration updated.', settings_clear_logs: 'Clear Activity Logs', settings_cleared: 'Activity logs cleared.',
    nine_router_title: '9Router Provider Integration',
    nine_router_sub: 'Register novagravity into local 9Router (port 20128) as an OpenAI-compatible provider node with prefix grav/*.',
    nine_router_injected: 'Injected (Active in 9Router)',
    nine_router_not_injected: 'Not Injected (Optional)',
    nine_router_btn_inject: 'Inject to 9Router',
    nine_router_btn_remove: 'Remove from 9Router',
    nine_router_btn_test: 'Test 9Router Route',
    nine_router_prefix: 'Provider Prefix',
    nine_router_endpoint: 'OpenAI Base URL',
    load_error: 'Failed to load status', no_response: 'No response from model.', policy_title: 'Google Cloud Code Policy Notice',
    minutes: 'min',
    auto_swap_title: 'Automatic account failover',
    auto_swap_on: 'Auto-swap on',
    auto_swap_off: 'Auto-swap off',
    auto_swap_unsupervised: 'daemon is not supervising - the request path moves on quota refusal',
    auto_swap_active: 'Serving',
    auto_swap_lowest: 'Lowest quota',
    auto_swap_resets: 'resets',
    auto_swap_last_move: 'Last automatic move',
    auto_swap_managed: 'Moved by the request path'
  },
  zh: {
    overview: '概览', accounts: '账号', models: '模型与配额', playground: '模型测试', activity: '活动记录', settings: '设置',
    nav_overview: '概览', nav_accounts: '账号', nav_models: '模型与配额', nav_playground: '模型测试', nav_activity: '活动记录', nav_settings: '设置',
    plugin_connected: '插件已连接', plugin_stale: '账户库不可用', refresh: '刷新', theme: '主题', language: '中文 / EN',
    verification_badge: '需要验证',
    kpi_accounts: '账号池', kpi_accounts_sub: 'OpenCode Antigravity 账户库',
    kpi_models: '可用模型', kpi_models_sub: 'Google Cloud Code 网关目录',
    kpi_quota: '最低剩余配额', kpi_quota_sub: '模型系列速率限制',
    kpi_requests: '今日模型测试', kpi_requests_sub: '来自本面板的真实请求',
    verified_ok: '账号已验证',
    verify_title: '账号需要 Google 验证',
    verify_body: 'Google 要求对该账号进行一次安全确认。请在 Google 页面完成确认后返回并重新检查。',
    verify_open: '打开验证链接', verify_check: '重新检查状态', verify_checking: '检查中…', verify_done: '已验证，无需操作。',
    add_account: '+ 连接账号',
    add_modal_title: '连接 Google Antigravity 账号',
    add_modal_step1: '1. 点击“前往 Google 授权”在浏览器中完成登录并授权。',
    add_modal_step2: '2. 若浏览器跳转至 localhost:51121 并提示“无法访问此网站”（Windows 常见端口占用），请直接复制浏览器地址栏的完整 URL 并粘贴至下方：',
    add_modal_btn: '前往 Google 授权',
    add_modal_paste_placeholder: '粘贴重定向完整网址（例如：http://localhost:51121/oauth-callback?code=...）',
    add_modal_exchange_btn: '完成连接并保存',
    add_modal_close: '关闭',
    add_modal_success: '账号已成功连接！',
    rate_title: '配额', rate_sub: 'Google Cloud Code 报告的剩余配额',
    rate_account_sub: '快照账号', rate_account_unknown: '未知账号', rate_generated_at: '快照时间',
    quota_5h_label: '5 小时剩余', quota_weekly_label: '每周剩余',
    quota_no_weekly: '此账号暂无每周配额。', quota_full_summary: '全部 {count} 个模型组当前剩余配额为 100%', quota_full_detail: '此账号的 5 小时配额目前尚未使用。', quota_show_models: '查看模型明细',
    quota_5h_caption: '剩余配额 · 5 小时窗口', quota_5h_full: '所有模型组的 5 小时剩余配额均为满额', quota_5h_mixed: '按模型的剩余配额', quota_remaining: '剩余', quota_reset_short: '重置', quota_weekly_caption: '剩余配额 · 每周窗口', quota_lowest: '最低', quota_5h_axis: '5 小时剩余配额', quota_weekly_axis: '每周剩余配额',
    quota_chart_reset: '下次重置',
    rate_empty: '暂无 5 小时配额数据，请点击刷新。',
    weekly_title: '每周配额', weekly_sub: 'Google 报告的账户级用量窗口',
    weekly_empty: '当前账号暂无每周配额数据。',
    weekly_full: '此快照中每周窗口未被消耗（显示的是剩余量，不是用量）。',
    weekly_gemini: 'Gemini 每周', weekly_third_party: 'Claude 与 GPT 每周',
    chat_title: '实时对话', chat_sub: '通过 OpenAI 兼容网关发送一次请求',
    chat_send: '发送消息', chat_placeholder: '输入消息…', chat_clear: '清空对话',
    chat_empty: '本次会话还没有测试记录。', chat_you: '你', chat_running: '正在等待网关响应…',
    quota_detail_title: '配额明细', quota_detail_sub: '各模型与共享配额窗口', models_count: '个模型',
    notices_show: '展开公告', notices_hide: '收起公告',
    rate_all_full: '此快照中 Google 报告剩余 100%。这是剩余配额，不是用量。',
    rate_partial: '条形图显示剩余配额，重置时间列在下方。',
    usage_title: '按模型的请求数', usage_sub: '面板真实请求数按模型排序，使用最多的在最上',
    usage_empty: '暂无请求。运行一次模型测试即可填充图表。',
    mix_title: '按模型家族划分的请求构成', mix_sub: '面板真实请求在各家族中的占比',
    mix_empty: '暂无请求记录。',
    daily_title: '每日请求量', daily_sub: '每天成功与失败的面板请求数',
    daily_empty: '暂无每日历史记录。',
    daily_ok: '成功', daily_fail: '失败', family_share: '占比',
    reset_in: '重置倒计时', reset_unknown: '重置时间未知',
    request_count: '请求数', token_count: '已用令牌', quota_notice: '注意：Claude 模型共享一个统一 Pro 配额桶；Gemini CLI 配额按具体模型显示。',
    gateway_refresh: '同步实时配额', gateway_refreshed: '网关数据已成功刷新',
    family_claude: 'claude · 共享配额', family_gemini_pro: 'gemini pro · 共享配额', family_gemini_flash: 'gemini flash · 共享配额', family_other: '其他',
    argon_notice: 'Gemini 4 Argon 虽在 Google 目录中，但对当前 Pro 套餐标记为不可用，测试请求将返回 404。',
    model_alias_note: '保留旧版显示名称；底层真实网关 ID 显示在下方。',
    probe_accounts: '探测账户', probe_running: '探测中...',
    egress_ip: '出口 IP', egress_measure: '测量出口 IP', egress_measuring: '测量中...',
    egress_never: '未测量', egress_shared: 'IP 相同', egress_host: '主机', egress_via_proxy: '经代理',
    egress_duplicates_title: '共用出口 IP 的账户',
    egress_duplicates_note: '多个账户共用一个地址时，Google 很容易把它们关联起来。给它们配置各自的代理即可分离流量。',
    egress_no_duplicates: '没有两个账户共用同一个出口 IP。',
    egress_proxy_title: '出口代理',
    egress_proxy_sub: '决定每个账号通过什么途径访问 Google，也就决定了它使用哪个出口地址。',
    egress_proxy_source: '代理来源',
    egress_proxy_url: '代理地址',
    egress_source_sticky: '每账号独立会话',
    egress_source_rotating: '共用轮换代理',
    egress_source_per_account: '按账号单独代理',
    egress_hint_sticky: '每个账号使用各自的会话标识，代理为每个账号固定一个独立出口。代理需要是支持 X-NP-Session 的 sticky 监听端口。',
    egress_hint_rotating: '所有账号共用同一个轮换代理。地址每次请求都会变化，账号之间无法区分。',
    egress_hint_per_account: '每个账号使用自己配置的代理；未配置的账号回落到共用代理。',
    egress_active_source: '代理来源',
    client_identity_title: '出站客户端标识',
    client_identity_checked: 'terakhir dicek',
    client_identity_never: 'belum pernah dicek',
    client_identity_refresh: 'Cek rilis terbaru',
    egress_check_proxy: '检测代理', egress_checking_proxy: '检测中...',
    egress_proxy_ready: '代理可用', egress_proxy_unreachable: '代理不可用',
    egress_routing_label: '模型流量走代理',
    egress_routing_on: '已开启：模型请求经各账号自己的代理发出。会多一跳网络，响应因此变慢。',
    egress_routing_off: '已关闭：模型请求直接发出。更快，但所有账号共用同一个出口地址。',
    egress_routing_state: '流量路由',
    quota_synced: '配额已同步', quota_stale: '配额已过期', quota_never: '配额从未同步',
    accounts_summary: '账户池摘要', email: '邮箱', status: '状态', project: '项目', action: '操作', no_accounts: '账户库中暂无账号。',
    accounts_title: '账户池', enabled: '启用', disabled: '停用', tier: '套餐', set_active: '设为主账号', active_badge: '当前主账号',
    subscription: '订阅', subscription_paid: '已付费', subscription_trial: '试用', subscription_free: '免费', subscription_unknown: '未检查',
    status_check_btn: '检查账号状态', status_check_note: '只读取 Google 的元数据。不消耗配额，也不发送模型请求。',
    status_check_result: '已检查 {n} 个账号：{ok} 个正常，{verify} 个待验证，{suspended} 个已封禁。',
    status_suspended_badge: '已封禁', status_verify_badge: '待验证',
    swap_title: '账户池（实时）', swap_refresh: '刷新', swap_note: '配额与可用状态直接读自负责轮换的切换守护进程，与请求路径使用的是同一份状态。',
    swap_active_label: '守护进程账号', swap_active: '使用中', swap_eligible: '可用',
    swap_quota: '剩余配额', swap_quota_unknown: '未知', swap_paid_accounts: '付费账号', swap_trial_accounts: '试用账号',
    swap_no_accounts: '守护进程没有登记任何账号。', swap_unavailable: '切换守护进程未运行，因此无法显示实时配额。上面的账号仍然可用。',
    swap_log_title: '切换日志', swap_log_time: '时间', swap_log_kind: '操作', swap_no_events: '还没有记录任何切换。',
    quota_policy_title: '配额用尽时',
    quota_policy_note: '有两种处理方式。消耗 AI 额度（credits）会让请求留在同一个账号上，这是靠单个订阅获得更多容量的官方方式。切换到另一个账号属于用多个账号循环扩大用量上限，Antigravity 条款不允许，因此默认关闭。',
    quota_policy_credits: '配额用尽时使用 AI credits',
    quota_policy_credits_note: 'credits 需要在账号上单独购买。这个开关只是告诉官方 CLI：套餐配额用完后改用 credits。',
    quota_policy_balance: 'credits 余额',
    quota_policy_balance_account: '所属账号',
    quota_policy_balance_none: '该账号没有 credits',
    quota_policy_balance_error: '读取失败',
    quota_policy_balances_title: '各账号 credits 余额',
    quota_policy_balances_note: '余额不在配额报告里。它由官方 CLI 逐个账号读取，读完后会把守护进程切回原来的账号。结果保留十五分钟，所以不会每次打开面板都切换。',
    quota_policy_balances_refresh: '立即读取全部余额',
    quota_policy_balances_reading: '正在读取。守护进程会逐个切换账号，需要一点时间。',
    quota_policy_balances_read: '刚读取',
    quota_policy_balances_cached: '缓存',
    quota_policy_balances_restored: '守护进程已切回',
    quota_policy_balances_none: '没有 credits',
    quota_policy_balances_failed: '读取失败',
    rotation_title: '当前由谁服务',
    rotation_note: '守护进程自己会在账号之间切换。这里显示正在服务的账号、距离切换线还有多远，以及会切到哪个账号。',
    rotation_serving: '当前服务',
    rotation_standby: '接替者',
    rotation_none: '没有账号符合条件',
    rotation_switch_at: '切换线',
    rotation_gap: '距离切换还剩',
    rotation_due: '现在就应该切换',
    rotation_due_none: '暂时不需要切换',
    rotation_keyring_stuck: '轮换被固定的会话冻结',
    rotation_candidates: '守护进程的考虑顺序',
    rotation_off: '自动切换已关闭。',
    rotation_recent: '最近的切换',
    quota_policy_remaining: '剩余',
    rotation_notice_due_title: '该切换了',
    rotation_notice_due_body: '当前服务的账号已经低于守护进程的切换线，下个回合就该切走。',
    rotation_notice_moved_title: '账号换了',
    rotation_notice_moved_body: '守护进程切到了另一个账号。',
    rotation_notice_active: '当前服务',
    rotation_notice_standby: '接替',
    rotation_notice_checking: '检查中',
    quota_policy_autoswap: '配额用尽时让守护进程切换账号',
    quota_policy_autoswap_note: '自动切换会换到另一个账号继续工作。关闭后请求留在当前账号，缺口由 credits 补上。',
    quota_policy_enabled: '开启', quota_policy_disabled: '关闭',
    quota_policy_save: '保存', quota_policy_saved: '策略已保存。',
    quota_policy_pending: '守护进程在启动时读取策略。重启后生效。',
    quota_policy_file: '设置文件',
    account_quota_title: '各账号配额',
    account_quota_note: '读自负责轮换的守护进程，它会轮询每个账号。刷新这个不会向 Google 发请求。',
    account_quota_refresh: '刷新全部账号',
    account_quota_refreshed: '所有账号的配额已刷新',
    account_quota_refresh_failed: '刷新被拒绝',
    account_quota_window: '窗口', account_quota_remaining: '剩余', account_quota_reset: '重置',
    account_quota_no_pools: '没有配额数据',
    served_by: '由哪个账号提供',
    remove: '移除', remove_confirm: '确定从 OpenCode 账户库移除此账号？操作前会先备份账户库文件。',
    model_catalog: 'Antigravity 模型目录', model_id: '模型', family: '系列', max_tokens: '最大令牌', output_tokens: '最大输出', quota: '剩余配额', reset: '重置时间', note: '提示', disabled_tag: '不可用',
    playground_title: '模型测试', quota_warning: '配额提示：此测试会向 Google Cloud Code 发送真实请求并消耗选中账号的配额。', playground_pacing_note: '请求已限速：每账号每秒一次、每分钟 30 次。紧接着发出的第二个请求会被延后，而不是被丢弃。', target_model: '目标模型', prompt: '测试提示词', consent: '我了解这是真实请求并会消耗 Antigravity 配额。', send_test: '发送测试请求', refresh_models: '↻ 刷新目录', result_placeholder: '测试结果将在此显示。', latency: '延迟', tokens: '令牌', thought: '思考过程',
    activity_title: '面板请求审计', activity_note: '通过本面板执行的真实请求记录。', time: '时间', event: '事件', result: '结果', ok: '成功', fail: '失败',
    account: '账号', attempts: '尝试次数',
    activity_upstream_total: '上游调用', activity_accounts_used: '使用账号数', activity_rotated: '已轮换',
    settings_title: '运行时配置与偏好设置', app_name: '应用名称', local_binding: '本地监听', integration: '集成方式', plugin: '插件包', gateway: '网关地址',
    agent_pool_title: 'Agent 会话池', agent_pool_note: '活跃的对话会保留其 agent 进程，下一轮无需再次付出启动开销。', agent_pool_sessions: '活跃会话', agent_pool_max: '会话上限', agent_pool_idle: '空闲丢弃',
    settings_primary_acc: '当前主用账号', settings_default_model: '默认测试模型', settings_temp: '采样温度 (Temperature)', settings_max_tokens: '最大输出令牌',
    settings_budget_title: '出站请求预算',
    settings_budget_note: '所有通往 Google 的路径都共用这份预算。超出预算的请求会被延后而不是丢弃，因此限制过紧表现为延迟，而不是失败。',
    settings_budget_per_account: '每账号', settings_budget_min_gap: '最小间隔', settings_budget_pool: '整个号池', settings_budget_per_minute: '次请求/分钟',
    settings_rot_strat: '账号轮换算法', settings_sched_mode: '速率限制调度模式',
    settings_sched_balance: 'Balance 均衡模式（遭遇限流立即切换账号 - 推荐多账号使用）',
    settings_sched_cache: 'Cache-First 缓存优先（等待同一账号恢复）',
    settings_sched_perf: 'Performance-First 性能优先（全账号轮询分流）',
    settings_soft_quota: '软配额保护阈值（100% = 允许用尽全部配额）',
    settings_switch_first: '首次遭遇限流立即切换至下一个账号',
    settings_save_btn: '保存设置', settings_saved: '设置已成功保存！已同步至 OpenCode 运行时。', settings_clear_logs: '清空活动日志', settings_cleared: '活动日志已清空。',
    nine_router_title: '9Router 节点集成',
    nine_router_sub: '将 novagravity 作为 OpenAI 兼容 Provider 注册至本地 9Router (端口 20128)，前缀为 grav/*。',
    nine_router_injected: '已注入（9Router 中活跃）',
    nine_router_not_injected: '未注入（可选）',
    nine_router_btn_inject: '注入到 9Router',
    nine_router_btn_remove: '从 9Router 移除',
    nine_router_btn_test: '测试 9Router 路由',
    nine_router_prefix: '模型前缀',
    nine_router_endpoint: 'OpenAI 接口地址',
    load_error: '无法加载状态', no_response: '模型未返回内容。', policy_title: 'Google Cloud Code 政策公告',
    minutes: '分钟'
  }
};

function t(key) {
  const lang = document.documentElement.getAttribute('data-lang') || 'en';
  return UI_TEXT[lang]?.[key] ?? UI_TEXT.en[key] ?? key;
}

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[ch]));
}

/* --------------------------- Theme & Language --------------------------- */

function updateThemeIcon() {
  const theme = document.documentElement.getAttribute('data-theme') || 'dark';
  const iconSpan = document.getElementById('themeIcon');
  if (!iconSpan) return;
  if (theme === 'dark') {
    // Show Sun icon to indicate clicking will switch to Light
    iconSpan.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="theme-sun"><circle cx="12" cy="12" r="5"></circle><line x1="12" y1="1" x2="12" y2="3"></line><line x1="12" y1="21" x2="12" y2="23"></line><line x1="4.22" y1="4.22" x2="5.64" y2="5.64"></line><line x1="18.36" y1="18.36" x2="19.78" y2="19.78"></line><line x1="1" y1="12" x2="3" y2="12"></line><line x1="21" y1="12" x2="23" y2="12"></line><line x1="4.22" y1="19.78" x2="5.64" y2="18.36"></line><line x1="18.36" y1="5.64" x2="19.78" y2="4.22"></line></svg>`;
  } else {
    // Show Moon icon to indicate clicking will switch to Dark
    iconSpan.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="theme-moon"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"></path></svg>`;
  }
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') || 'dark';
  const next = current === 'dark' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', next);
  if (next === 'dark') {
    document.documentElement.classList.add('dark');
  } else {
    document.documentElement.classList.remove('dark');
  }
  localStorage.setItem('novagravity_theme', next);
  updateThemeIcon();
  if (state.charts.rate || state.charts.weekly) renderQuotaCharts();
  if (state.charts.usage) renderUsageChart();
  if (state.charts.mix) renderMixChart();
  if (state.charts.daily) renderDailyChart();
}

function cycleLang() {
  const current = document.documentElement.getAttribute('data-lang') || 'en';
  const next = current === 'en' ? 'zh' : 'en';
  document.documentElement.setAttribute('data-lang', next);
  localStorage.setItem('novagravity_lang', next);
  applyTranslations();
  renderContent();
}

function applyTranslations() {
  document.querySelectorAll('[data-i18n]').forEach((el) => {
    el.textContent = t(el.dataset.i18n);
  });
  const currentLang = document.documentElement.getAttribute('data-lang') || 'en';
  const langText = document.getElementById('langText');
  if (langText) langText.textContent = currentLang === 'en' ? 'EN' : '中文';
  document.querySelectorAll('#nav button').forEach((btn) => {
    const span = btn.querySelector('span');
    if (span) span.textContent = t(`nav_${btn.dataset.page}`);
  });
  updateThemeIcon();
}

/* ------------------------------ Data Fetching ------------------------------ */

async function getJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json().catch(() => ({}));
  if (!res.ok && !data.error) data.error = `HTTP ${res.status}`;
  return data;
}

async function loadAll({ silent = false } = {}) {
  if (!silent) state.loading = true;
  const [status, activity, settings, nineRouter, userAgent, swapStatus, agentPool, quotaPolicy] = await Promise.all([
    getJson('/api/status').catch((err) => ({ error: err.message })),
    getJson('/api/action/activity').catch(() => ({ entries: [], summary: null })),
    getJson('/api/action/settings').catch(() => null),
    getJson('/api/action/9router-status').catch(() => null),
    getJson('/api/action/user-agent').catch(() => null),
    // The swap daemon may not be running. That is a state to show, not an
    // error to hide, so a failure resolves to an unavailable marker.
    getJson('/api/action/swap-status').catch(() => ({ ok: false, available: false })),
    // The agent pool is a counter. Its absence is not a failure.
    getJson('/api/action/agent-pool').catch(() => null),
    // How a quota runs out. The files belong to the official tooling, so
    // this can be missing without anything being broken.
    getJson('/api/action/quota-policy').catch(() => null)
  ]);
  state.status = status;
  state.activity = activity;
  state.settings = settings;
  state.nineRouter = nineRouter;
  state.userAgent = userAgent;
  state.swapStatus = swapStatus;
  state.agentPool = agentPool;
  state.quotaPolicy = quotaPolicy;
  state.creditBalance = await getJson('/api/action/credit-balance').catch(() => null);
  state.rotationState = await getJson('/api/action/rotation-state').catch(() => null);
  state.rotationNotice = await getJson('/api/action/rotation-notice').catch(() => null);
  state.verification = await getJson('/api/action/verify-status').catch((err) => ({ error: err.message }));
  state.loading = false;
  updateKpis();
  renderContent();
}

function updateKpis() {
  const accounts = state.status?.accounts || [];
  const models = state.status?.models || [];
  const enabled = models.filter((m) => !m.disabled);
  const groups = state.status?.quotaGroups || [];
  const worst = groups.reduce((min, g) => (min === null || g.remainingFraction < min ? g.remainingFraction : min), null);
  const summary = state.activity?.summary;

  const kpiAcc = document.getElementById('kpiAccounts');
  const kpiMod = document.getElementById('kpiModels');
  const kpiQ = document.getElementById('kpiQuota');
  const kpiReq = document.getElementById('kpiRequests');

  if (kpiAcc) kpiAcc.textContent = String(accounts.length);
  if (kpiMod) kpiMod.textContent = String(enabled.length);
  if (kpiQ) kpiQ.textContent = worst === null ? '—' : `${Math.round(worst * 100)}%`;
  // The card says "today", so it must count today only. The previous value
  // showed the lifetime total, which read as a much larger number than the
  // activity log actually holds for a single day.
  if (kpiReq) kpiReq.textContent = String(todayRequestCount(summary));

  const badge = document.getElementById('gatewayStatusBadge');
  if (badge) {
    if (state.verification?.needsVerification) {
      badge.className = 'nc-band-badge is-warn';
      badge.textContent = t('verification_badge');
    } else if (state.status?.available) {
      badge.className = 'nc-band-badge';
      badge.textContent = t('plugin_connected');
    } else {
      badge.className = 'nc-band-badge is-fail';
      badge.textContent = t('plugin_stale');
    }
  }
}

/* ----------------------------- Countdown Timer ----------------------------- */

function resetText(iso) {
  if (!iso) return t('reset_unknown');
  const target = Date.parse(iso);
  const diff = target - Date.now();
  if (!Number.isFinite(diff)) return t('reset_unknown');
  const targetDate = new Date(target);
  const timeStr = targetDate.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  if (diff <= 0) return `${t('reset_in')} 0m (${timeStr})`;
  const minutes = Math.round(diff / 60000);
  const hours = Math.floor(minutes / 60);
  const remMinutes = minutes % 60;
  const isZh = (document.documentElement.getAttribute('data-lang') || 'en') === 'zh';
  const duration = isZh
    ? `${hours > 0 ? `${hours}小时` : ''}${remMinutes}分`
    : `${hours > 0 ? `${hours}h ` : ''}${remMinutes}m`;
  return `${t('reset_in')} ${duration} (${timeStr})`;
}

// Live timer tick
setInterval(() => {
  document.querySelectorAll('[data-reset-time]').forEach((el) => {
    el.textContent = resetText(el.getAttribute('data-reset-time'));
  });
  document.querySelectorAll('[data-quota-age]').forEach((el) => {
    const st = quotaAgeState();
    el.textContent = st.text;
    el.className = `badge ${st.stale ? 'badge-warn' : 'badge-soft'}`;
  });
}, 15000);

// The rotation notice.
//
// The daemon moves on its own, and a move that happens while nobody is
// looking is a move nobody knows about. So the state is checked on a
// timer, and the banner says so at the top of the page.
//
// A move is reported once. After that the notice goes back to saying only
// what is true now.
setInterval(async () => {
  const notice = await getJson('/api/action/rotation-notice').catch(() => null);
  if (!notice) return;

  const before = state.rotationNotice;
  const changed = before?.active !== notice.active || before?.switchDue !== notice.switchDue;

  state.rotationNotice = notice;

  if (notice.switchedTo || changed) renderContent();
}, 60000);

/* ----------------------------- UI Actions ----------------------------- */

function openVerification() {
  const url = state.verification?.verificationUrl;
  if (!url) {
    alert(t('verify_done'));
    return;
  }
  window.open(url, '_blank', 'noopener');
}

async function recheckVerification(btn) {
  if (btn) btn.disabled = true;
  state.verification = await getJson('/api/action/verify-status?force=1');
  if (btn) btn.disabled = false;
  updateKpis();
  renderContent();
}

let activeOAuthUrl = '';

let addAccountPoller = null;

async function startAddAccount() {
  const res = await getJson('/api/action/oauth-start');
  if (res.error) {
    alert(res.error);
    return;
  }
  activeOAuthUrl = res.url;
  showAddAccountModal();
  window.open(res.url, '_blank', 'noopener');

  // Background auto-poller: if the browser completed oauth on port 7155, close modal automatically
  const initialCount = (state.status?.accounts || []).length;
  if (addAccountPoller) clearInterval(addAccountPoller);
  addAccountPoller = setInterval(async () => {
    await loadAll({ silent: true });
    const currentCount = (state.status?.accounts || []).length;
    if (currentCount > initialCount) {
      clearInterval(addAccountPoller);
      addAccountPoller = null;
      closeAddAccountModal();
      alert(t('add_modal_success'));
    }
  }, 2500);
}

function showAddAccountModal() {
  let modal = document.getElementById('accountModal');
  if (!modal) {
    modal = document.createElement('div');
    modal.id = 'accountModal';
    modal.className = 'modal-backdrop';
    document.body.appendChild(modal);
  }
  modal.innerHTML = `
    <div class="modal-content">
      <h2 style="font-family:var(--display); font-size:18px; margin-bottom:12px;">${t('add_modal_title')}</h2>
      <p class="small muted" style="margin-bottom:8px;">${t('add_modal_step1')}</p>
      <div style="margin-bottom:14px;">
        <button class="btn small-btn" onclick="window.open('${activeOAuthUrl}', '_blank', 'noopener')">${t('add_modal_btn')}</button>
      </div>
      <p class="small muted" style="margin-bottom:8px;">${t('add_modal_step2')}</p>
      <div class="form-col" style="margin-bottom:16px;">
        <input type="text" id="pasteCallbackInput" placeholder="${escapeHtml(t('add_modal_paste_placeholder'))}">
      </div>
      <div style="display:flex; justify-content:flex-end; gap:8px;">
        <button class="btn btn-muted small-btn" onclick="closeAddAccountModal()">${t('add_modal_close')}</button>
        <button class="btn small-btn" id="exchangeBtn" onclick="submitCallbackUrl()">${t('add_modal_exchange_btn')}</button>
      </div>
    </div>
  `;
  modal.style.display = 'flex';
}

function closeAddAccountModal() {
  if (addAccountPoller) {
    clearInterval(addAccountPoller);
    addAccountPoller = null;
  }
  const modal = document.getElementById('accountModal');
  if (modal) modal.style.display = 'none';
}

async function submitCallbackUrl() {
  const input = document.getElementById('pasteCallbackInput');
  const btn = document.getElementById('exchangeBtn');
  const val = input?.value.trim();
  if (!val) {
    input?.focus();
    return;
  }
  btn.disabled = true;
  btn.textContent = 'Connecting…';
  try {
    const res = await getJson('/api/action/exchange-code', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: val })
    });
    if (res.ok) {
      alert(t('add_modal_success'));
      closeAddAccountModal();
      await loadAll();
    } else {
      // Check if account was already added by background callback
      await loadAll({ silent: true });
      const currentVault = state.status?.accounts || [];
      const isAlreadyInVault = currentVault.some(a => val.includes(a.email));
      if (isAlreadyInVault) {
        alert(t('add_modal_success'));
        closeAddAccountModal();
      } else {
        alert(res.error || 'Failed to exchange token');
      }
    }
  } catch (err) {
    alert('Connection error: ' + err.message);
  } finally {
    btn.disabled = false;
    btn.textContent = t('add_modal_exchange_btn');
  }
}

async function setActiveAccount(index) {
  const res = await getJson('/api/action/set-active-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ index })
  });
  if (res.ok) {
    if (res.quota?.error) {
      alert(`Account switched, but quota refresh failed (${res.quota.error}). Bars may still show the previous account until the next sync.`);
    } else if (!res.quota) {
      alert('Account switched. Quota refresh is not running, so bars may still show the previous account. Use “Sync Live Quotas” to refresh.');
    }
    await loadAll();
  } else {
    alert(res.error || 'Failed to set active account');
  }
}

async function toggleAccountEnabled(email, enabled) {
  const res = await getJson('/api/action/toggle-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, enabled })
  });
  if (res.ok) {
    await loadAll();
  } else {
    alert(res.error || 'Failed to toggle account');
  }
}

async function removeAccount(email) {
  if (!email) return;
  if (!confirm(`${t('remove_confirm')}\n\n${email}`)) return;
  const res = await getJson('/api/action/remove-account', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email })
  });
  if (res.ok) {
    await loadAll();
  } else {
    alert(res.error || 'Failed to remove account');
  }
}

async function refreshCatalog(btn) {
  if (btn) btn.disabled = true;
  await getJson('/api/action/refresh-models', { method: 'POST' });
  if (btn) btn.disabled = false;
  await loadAll({ silent: true });
}

async function refreshRateLimits(btn) {
  if (btn) btn.disabled = true;
  await getJson('/api/action/refresh-rate-limits', { method: 'POST' });
  if (btn) btn.disabled = false;
  await loadAll({ silent: true });
}

async function probeAccounts(btn) {
  if (btn) { btn.disabled = true; btn.textContent = t('probe_running'); }
  await getJson('/api/action/probe-accounts?force=1', { method: 'POST' });
  if (btn) btn.disabled = false;
  await loadAll({ silent: true });
}

// The status check asks Google what each account is entitled to right now.
// It is a metadata call, so unlike the health probe it spends no quota and
// sends no model request. That is what makes it safe to run on a timer, and
// what lets an account Google unbanned come back without anyone editing a
// file by hand.
async function checkAccountStatuses(btn) {
  if (btn) { btn.disabled = true; btn.textContent = t('probe_running'); }
  try {
    const result = await getJson('/api/action/check-statuses?force=1', { method: 'POST' });
    const summary = result?.summary || {};
    if (summary.total) {
      alert(t('status_check_result')
        .replace('{n}', summary.total)
        .replace('{ok}', summary.ok || 0)
        .replace('{verify}', summary.verify || 0)
        .replace('{suspended}', summary.suspended || 0));
    }
  } catch (error) {
    alert(String(error?.message || error).slice(0, 200));
  }
  if (btn) btn.disabled = false;
  await loadAll({ silent: true });
}

// Measuring the egress IP sends one request per account, each over that
// account's own proxy when it has one. The button stays disabled until the
// last measurement lands so a second click cannot double the traffic.
// The egress measurement used to report the address novagravity used per
// account. In the agent path the agent makes the connection, so there is no
// per-account address left to measure. The button is gone with it.

async function handle9RouterInject(btn) {
  if (btn) btn.disabled = true;
  const res = await getJson('/api/action/9router-inject', { method: 'POST' });
  if (btn) btn.disabled = false;
  if (res.injected) {
    alert('Successfully registered novagravity into 9Router (prefix: grav/*)!');
  } else {
    alert(res.error || 'Failed to inject into 9Router');
  }
  await loadAll();
}

async function handle9RouterRemove(btn) {
  if (btn) btn.disabled = true;
  const res = await getJson('/api/action/9router-remove', { method: 'POST' });
  if (btn) btn.disabled = false;
  alert('Removed novagravity from 9Router.');
  await loadAll();
}

async function handle9RouterTest(btn) {
  if (btn) btn.disabled = true;
  const res = await getJson('/api/action/9router-test', { method: 'POST' });
  if (btn) btn.disabled = false;
  alert(`9Router Test Result (HTTP ${res.status}):\n${res.body || (res.ok ? 'OK' : 'Failed')}`);
}

/* One card per row, newest at the bottom: never a side-by-side grid. */
function renderChatColumn() {
  const host = document.getElementById('pgThread');
  if (!host) return;
  if (!state.chat.length) {
    host.innerHTML = `<p class="muted small">${t('chat_empty')}</p>`;
    return;
  }
  host.innerHTML = state.chat.map((card) => {
    const pending = card.ok === null;
    const badge = pending
      ? `<span class="badge badge-soft">${t('chat_running')}</span>`
      : `<span class="badge ${card.ok ? 'badge-ok' : 'badge-fail'}">${card.ok ? t('ok') : t('fail')}</span>`;
    const metaParts = [];
    if (card.ok) metaParts.push(`${t('latency')}: ${card.ms ?? '—'} ms`);
    if (card.ok && card.usage) {
      metaParts.push(`${t('tokens')}: ${card.usage.promptTokenCount ?? '—'} → ${card.usage.candidatesTokenCount ?? '—'}`);
    }
    if (card.generation) {
      metaParts.push(`temp ${card.generation.temperature} · max ${card.generation.maxOutputTokens}`);
    }
    const meta = metaParts.join(' · ');
    return `
      <article class="chat-card" data-model="${escapeHtml(card.model)}">
        <div class="chat-card-head">
          <code class="tiny">${escapeHtml(card.model)}</code>
          ${badge}
        </div>
        <div class="chat-card-body"><b>${t('chat_you')}</b> · ${escapeHtml(card.prompt)}</div>
        <div class="chat-card-body ${pending || card.ok ? '' : 'is-error'}">${escapeHtml(pending ? '…' : card.ok ? card.text : card.error)}</div>
        ${card.thought ? `<details class="chat-thought"><summary>${t('thought')}</summary><div class="chat-card-body">${escapeHtml(card.thought)}</div></details>` : ''}
        ${meta ? `<div class="chat-card-meta muted small">${escapeHtml(meta)}</div>` : ''}
      </article>`;
  }).join('');
  host.scrollTop = host.scrollHeight;
}

function clearChat() {
  state.chat = [];
  renderChatColumn();
}

// The request spends real quota, so the button stays disabled until the
// consent is ticked. A filled button that does nothing when clicked reads
// as a broken control.
function syncConsentButton() {
  const consent = document.getElementById('pgConsent');
  const button = document.getElementById('pgRun');
  if (button) button.disabled = !consent?.checked;
}

async function runCheck() {
  const consent = document.getElementById('pgConsent');
  if (!consent?.checked) {
    // The consent is there for a reason: the request spends real quota. The
    // button says it is ready, so the box has to be ticked first.
    consent?.focus();
    return;
  }
  const model = document.getElementById('pgModel').value;
  const prompt = document.getElementById('pgPrompt').value;
  const button = document.getElementById('pgRun');
  button.disabled = true;

  const card = { model, prompt, ok: null, text: '', thought: '', error: null, ms: null, usage: null };
  state.chat.push(card);
  renderChatColumn();

  const data = await getJson('/api/action/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      prompt,
      temperature: state.settings?.temperature,
      maxOutputTokens: state.settings?.maxOutputTokens
    })
  });

  button.disabled = false;
  card.ok = Boolean(data.ok);
  card.text = data.ok ? (data.text || t('no_response')) : '';
  card.thought = data.ok ? (data.thought || '') : '';
  card.error = data.ok ? null : (data.error || t('no_response'));
  card.ms = data.ms ?? null;
  card.usage = data.usage || null;
  card.generation = data.generation || null;
  renderChatColumn();
  await loadAll({ silent: true });
}

// The proxy address in the settings says nothing about whether the listener
// is running. Checking it here turns a silent measurement failure into a
// visible answer.
async function checkEgressProxy(btn) {
  const badge = document.getElementById('egressProxyStatus');
  if (btn) btn.disabled = true;
  if (badge) badge.textContent = t('egress_checking_proxy');

  try {
    const res = await getJson('/api/action/proxy-health', { method: 'POST' });
    if (badge) {
      if (res.reachable) {
        badge.innerHTML = `<span class="badge badge-ok">${t('egress_proxy_ready')}</span>`;
      } else {
        badge.innerHTML = `<span class="badge badge-fail" title="${escapeHtml(res.error || '')}">${t('egress_proxy_unreachable')}</span>`;
      }
    }
  } catch (error) {
    if (badge) badge.innerHTML = `<span class="badge badge-fail">${t('egress_proxy_unreachable')}</span>`;
  }

  if (btn) btn.disabled = false;
}

async function saveSettings() {
  const defaultModel = document.getElementById('setDefModel')?.value;
  const temperature = parseFloat(document.getElementById('setTemp')?.value || '0.4');
  const maxOutputTokens = parseInt(document.getElementById('setMaxTok')?.value || '2048', 10);
  const account_selection_strategy = document.getElementById('setRotStrat')?.value || 'hybrid';
  const scheduling_mode = document.getElementById('setSchedMode')?.value || 'balance';
  const soft_quota_threshold_percent = parseInt(document.getElementById('setSoftQuota')?.value || '100', 10);
  const switch_on_first_rate_limit = document.getElementById('setSwitchFirst')?.checked ?? true;
  const egressProxySource = document.getElementById('setEgressProxySource')?.value || 'sticky-session';
  const egressProxyUrl = document.getElementById('setEgressProxyUrl')?.value || '';
  const egressProxyRouting = document.getElementById('setEgressProxyRouting')?.checked ?? false;
  // The request budget. The server clamps these into a usable range, so a
  // stray value cannot disable the protection.
  const budgetLimits = {
    maxPerMinute: parseInt(document.getElementById('setBudgetPerAccount')?.value || '30', 10),
    minGapMs: parseInt(document.getElementById('setBudgetMinGap')?.value || '1000', 10),
    poolMaxPerMinute: parseInt(document.getElementById('setBudgetPool')?.value || '45', 10)
  };

  const saveBtn = document.getElementById('saveSettingsBtn');
  if (saveBtn) saveBtn.disabled = true;

  const res = await getJson('/api/action/settings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      defaultModel,
      temperature,
      maxOutputTokens,
      account_selection_strategy,
      scheduling_mode,
      soft_quota_threshold_percent,
      switch_on_first_rate_limit,
      egressProxySource,
      egressProxyUrl,
      egressProxyRouting,
      budgetLimits
    })
  });
  if (saveBtn) saveBtn.disabled = false;
  if (res.ok) {
    alert(t('settings_saved'));
    await loadAll();
  }
}

async function handleClearLogs() {
  if (!confirm('Clear all dashboard activity logs?')) return;
  await getJson('/api/action/clear-activity', { method: 'POST' });
  alert(t('settings_cleared'));
  await loadAll();
}

/* ----------------------------- NovaMini Visual Charts ----------------------------- */

// Draws a value at the end of every horizontal bar. The chart plugin API is
// the only way to label bar ends here; the bundled build has no datalabels
// plugin.
//
// The label is opt-in per dataset: `dataset.valueLabel` must be set. Without
// it the plugin stays silent, so a plain bar chart of request counts is never
// annotated with a percentage it never had.
const quotaValueLabels = {
  id: 'quotaValueLabels',
  afterDatasetsDraw(chart) {
    if (chart.config.type !== 'bar') return;
    // Only horizontal bars have an end on the right; a vertical bar would
    // put the label on top of the bar's centre.
    if (chart.options?.indexAxis !== 'y') return;
    const { ctx } = chart;
    const dataset = chart.data.datasets[0];
    if (!dataset || !dataset.valueLabel) return;
    const meta = chart.getDatasetMeta(0);
    if (!meta || meta.hidden) return;
    const styles = getComputedStyle(document.documentElement);
    const ink = styles.getPropertyValue('--text').trim() || '#251e30';
    const prefix = dataset.valueLabel.prefix || '';
    const suffix = dataset.valueLabel.suffix || '';
    ctx.save();
    ctx.font = '700 11px Nunito, sans-serif';
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    ctx.fillStyle = ink;
    meta.data.forEach((bar, index) => {
      const value = dataset.data[index];
      if (!Number.isFinite(value)) return;
      // The chart reserves right padding, so a full bar still has room for
      // its label outside the fill. Keeping the label out of the bar avoids
      // the low-contrast case where dark text sits on a saturated fill.
      ctx.fillText(`${prefix}${value}${suffix}`, bar.x + 7, bar.y);
    });
    ctx.restore();
  }
};

Chart.register(quotaValueLabels);

function familyLabel(family) {
  if (family === 'claude') return 'claude';
  if (family === 'gemini-pro') return 'gemini pro';
  if (family === 'gemini-flash') return 'gemini flash';
  return family || 'other';
}

function rateGroupLabel(g) {
  if (g.modelId) {
    const name = g.displayName || g.modelId;
    if (g.modelId.startsWith('gemini-2.5-')) {
      return `${name} (${g.modelId.replace('gemini-', '')})`;
    }
    return name;
  }
  if (g.family === 'claude') return t('family_claude');
  if (g.family === 'gemini-pro') return t('family_gemini_pro');
  if (g.family === 'gemini-flash') return t('family_gemini_flash');
  return t('family_other');
}

// Axis labels have far less room than a legend. The upstream display name
// repeats the model id ("Gemini 3.5 Flash Lite · gemini-2.5-flash"), which
// pushes the label out of the plot on narrow screens, so the axis drops that
// duplicate suffix. The full name stays available in the tooltip.
function rateAxisLabel(g) {
  const base = g.displayName || g.modelId || rateGroupLabel(g);
  const trimmed = base.replace(/\s*[·(]\s*gemini[\w.\-]*\s*\)?\s*$/i, '').trim();
  if (trimmed.length <= 28) return trimmed;
  return g.modelId || trimmed.slice(0, 27).trimEnd() + '…';
}

// Requests recorded for the current local day. The activity summary keeps a
// per-day bucket, so this needs no extra request.
function todayRequestCount(summary) {
  const rows = summary?.byDay || [];
  if (!rows.length) return 0;
  const today = new Date();
  const key = [
    today.getFullYear(),
    String(today.getMonth() + 1).padStart(2, '0'),
    String(today.getDate()).padStart(2, '0')
  ].join('-');
  const row = rows.find((item) => item.day === key);
  return row ? (row.ok || 0) + (row.fail || 0) : 0;
}

// The 5-hour window is reported once per model, but most models share one
// window: the same remaining fraction with the same reset time. Listing the
// same window twenty times made the section unreadable and pushed the chart's
// axis labels off the canvas. Rows that describe one window become one row
// that says how many models it covers.
function groupQuotaWindows(groups) {
  const buckets = new Map();
  for (const group of groups || []) {
    if (!Number.isFinite(group?.remainingFraction)) continue;
    const family = group.family || 'other';
    const reset = group.resetTime || '';
    const key = `${family}|${group.remainingFraction}|${reset}`;
    const current = buckets.get(key);
    if (!current) {
      buckets.set(key, {
        family,
        modelId: group.modelId || null,
        displayName: group.displayName || group.modelId || rateGroupLabel(group),
        remainingFraction: group.remainingFraction,
        resetTime: group.resetTime || null,
        modelCount: 1
      });
      continue;
    }
    current.modelCount += 1;
  }

  return [...buckets.values()]
    .sort((a, b) => (a.remainingFraction ?? 1) - (b.remainingFraction ?? 1))
    .map((entry) => {
      if (entry.modelCount <= 1) return entry;
      const familyLabel =
        entry.family === 'claude'
          ? t('family_claude')
          : entry.family === 'gemini-pro'
            ? t('family_gemini_pro')
            : entry.family === 'gemini-flash'
              ? t('family_gemini_flash')
              : entry.family;
      return {
        ...entry,
        modelId: null,
        displayName: `${familyLabel} · ${entry.modelCount} ${t('models_count')}`
      };
    });
}

function renderQuotaCharts() {
  const groups = groupQuotaWindows(state.status?.quotaGroups || []);
  const weekly = state.status?.weeklyQuota || {};
  const entries = [
    ['gemini_weekly', weekly.gemini_weekly],
    ['third_party_weekly', weekly.third_party_weekly]
  ].filter(([, value]) => value && typeof value.remainingFraction === 'number');
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--text-muted').trim() || '#77707f';
  const primary = styles.getPropertyValue('--primary').trim() || '#6c4dbb';
  const accent = styles.getPropertyValue('--accent-foreground').trim() || primary;
  const toneOf = (fraction) => {
    const value = fraction ?? 1;
    if (value <= 0.2) return 'var(--fail)';
    if (value <= 0.5) return 'var(--warn)';
    return null;
  };
  const barOptions = (axisTitle) => ({
    indexAxis: 'y',
    responsive: true,
    maintainAspectRatio: false,
    layout: { padding: { right: 44, top: 2 } },
    scales: {
      x: {
        min: 0,
        max: 100,
        grid: { color: 'rgba(128,128,128,0.14)', drawTicks: false },
        border: { display: false },
        ticks: { color: ink, stepSize: 25, callback: (value) => `${value}%`, font: { size: 10 } },
        title: { display: true, text: axisTitle, color: ink, font: { size: 10, weight: '600' }, padding: { top: 10 } }
      },
      y: {
        grid: { display: false },
        border: { display: false },
        ticks: { color: ink, autoSkip: false, padding: 6, font: { size: 11, weight: '500' } }
      }
    },
    plugins: {
      legend: { display: false },
      tooltip: {
        displayColors: false,
        callbacks: {
          title: (items) => items.map((item) => item.dataset.fullLabels?.[item.dataIndex] || item.label),
          label: (ctx) => `${ctx.parsed.x}% ${t('quota_remaining')}`,
          afterLabel: (ctx) => `${t('quota_reset_short')} ${resetText(ctx.dataset.resetTimes?.[ctx.dataIndex])}`
        }
      }
    }
  });
  const drawPanel = ({ chartKey, canvasId, emptyId, legendId, data, label, axisLabel, axisTitle, baseColor, tone }) => {
    const canvas = document.getElementById(canvasId);
    if (!canvas) return;
    const empty = document.getElementById(emptyId);
    const legend = document.getElementById(legendId);
    if (!data.length) {
      if (state.charts[chartKey]) { state.charts[chartKey].destroy(); state.charts[chartKey] = null; }
      canvas.parentElement.hidden = true;
      if (empty) empty.hidden = false;
      if (legend) legend.innerHTML = '';
      return;
    }
    canvas.parentElement.hidden = false;
    if (empty) empty.hidden = true;
    if (state.charts[chartKey]) state.charts[chartKey].destroy();
    const colors = data.map((item) => tone?.(item) || baseColor);
    state.charts[chartKey] = new Chart(canvas, {
      type: 'bar',
      data: {
        labels: data.map(axisLabel || label),
        datasets: [{
          label: axisTitle,
          data: data.map((item) => Math.round(Math.max(0, Math.min(1, item.remainingFraction ?? 0)) * 100)),
          valueLabel: { suffix: '%' },
          fullLabels: data.map(label),
          resetTimes: data.map((item) => item.resetTime),
          backgroundColor: colors,
          hoverBackgroundColor: colors,
          borderRadius: 4,
          borderSkipped: false,
          barThickness: 10,
          maxBarThickness: 14,
          categoryPercentage: 0.78,
          barPercentage: 0.84
        }]
      },
      options: barOptions(axisTitle)
    });
    if (legend) {
      // The chart axis already carries the model names and the bar ends carry
      // the percentage, so the legend only adds what the chart cannot show:
      // the next reset time. When every row in the panel resets at the same
      // moment, one summary line replaces the repeated list.
      const resetTimes = [...new Set(data.map((item) => item.resetTime || ''))];
      const sharedReset = resetTimes.length === 1;
      if (sharedReset) {
        legend.innerHTML = `
        <div class="quota-legend-row quota-legend-summary">
          <span class="quota-legend-name">${t('quota_chart_reset')}</span>
          <span class="quota-legend-reset" data-reset-time="${data[0].resetTime || ''}">${escapeHtml(resetText(data[0].resetTime))}</span>
        </div>`;
      } else {
        // The name and the reset time sit on separate lines. Squeezing both
        // into one row broke long model names into single-character columns.
        // The name and the percentage are already on the chart (axis label
        // and bar end). The legend only adds the reset time, so it stays a
        // single line per row instead of restating the bar.
        legend.innerHTML = data.map((item, index) => `
        <div class="quota-legend-row">
          <span class="quota-legend-name"><i class="quota-legend-dot" style="--quota-dot:${colors[index]}"></i><b>${escapeHtml(label(item))}</b></span>
          <span class="quota-legend-reset" data-reset-time="${item.resetTime || ''}">${escapeHtml(resetText(item.resetTime))}</span>
        </div>`).join('');
      }
    }
  };
  drawPanel({
    chartKey: 'rate',
    canvasId: 'rateChart',
    emptyId: 'rateEmpty',
    legendId: 'rateLegend',
    data: groups,
    label: rateGroupLabel,
    axisLabel: rateAxisLabel,
    axisTitle: t('quota_5h_axis'),
    baseColor: primary,
    tone: (item) => toneOf(item.remainingFraction)
  });
  drawPanel({
    chartKey: 'weekly',
    canvasId: 'weeklyChart',
    emptyId: 'weeklyEmpty',
    legendId: 'weeklyLegend',
    data: entries.map(([key, value]) => ({ ...value, key })),
    label: (item) => item.displayName || (item.key === 'gemini_weekly' ? t('weekly_gemini') : t('weekly_third_party')),
    axisTitle: t('quota_weekly_axis'),
    baseColor: accent,
    tone: (item) => toneOf(item.remainingFraction)
  });
  const hint = document.getElementById('weeklyHint');
  if (hint) hint.textContent = entries.length && entries.every(([, value]) => value.remainingFraction >= 0.999) ? t('weekly_full') : '';
}

// Doughnut of the request mix per model family. A pie would read as one
// whole; a doughnut keeps the centre free for the total.
function renderMixChart() {
  const summary = state.activity?.summary;
  const canvas = document.getElementById('mixChart');
  if (!canvas) return;
  const empty = document.getElementById('mixEmpty');
  const legend = document.getElementById('mixLegend');
  const counts = new Map();
  for (const row of summary?.byModel || []) {
    const family = modelFamilyOf(row.model);
    counts.set(family, (counts.get(family) || 0) + row.count);
  }
  const slices = [...counts.entries()]
    .map(([family, count]) => ({ family, count }))
    .sort((a, b) => b.count - a.count);
  const total = slices.reduce((sum, slice) => sum + slice.count, 0);
  if (!total) {
    if (state.charts.mix) { state.charts.mix.destroy(); state.charts.mix = null; }
    canvas.parentElement.hidden = true;
    if (empty) empty.hidden = false;
    if (legend) legend.innerHTML = '';
    return;
  }
  canvas.parentElement.hidden = false;
  if (empty) empty.hidden = true;
  if (state.charts.mix) state.charts.mix.destroy();
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--text-muted').trim() || '#77707f';
  const surface = styles.getPropertyValue('--card').trim() || '#1f1a29';
  const palette = mixPalette();
  state.charts.mix = new Chart(canvas, {
    type: 'doughnut',
    data: {
      labels: slices.map((slice) => slice.family),
      datasets: [{
        data: slices.map((slice) => slice.count),
        backgroundColor: slices.map((_, index) => palette[index % palette.length]),
        borderColor: surface,
        borderWidth: 2,
        hoverOffset: 6
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      cutout: '62%',
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          callbacks: {
            label: (ctx) => `${ctx.label}: ${ctx.parsed} (${Math.round((ctx.parsed / total) * 100)}%)`
          }
        }
      }
    }
  });
  if (legend) {
    legend.innerHTML = slices.map((slice, index) => {
      const percent = Math.round((slice.count / total) * 100);
      return `
        <div class="quota-legend-row">
          <span class="quota-legend-name"><i class="quota-legend-dot" style="--quota-dot:${palette[index % palette.length]}"></i><b>${escapeHtml(slice.family)}</b><em>${percent}%</em></span>
          <span class="quota-legend-reset">${slice.count}</span>
        </div>`;
    }).join('');
  }
  const centre = document.getElementById('mixTotal');
  if (centre) centre.textContent = total.toLocaleString();
}

// Stacked columns per day: succeeded on top of failed. A single line of
// totals hid the failure spikes that make a day worth looking at.
function renderDailyChart() {
  const summary = state.activity?.summary;
  const canvas = document.getElementById('dailyChart');
  if (!canvas) return;
  const empty = document.getElementById('dailyEmpty');
  const rows = summary?.byDay || [];
  if (!rows.length) {
    if (state.charts.daily) { state.charts.daily.destroy(); state.charts.daily = null; }
    canvas.parentElement.hidden = true;
    if (empty) empty.hidden = false;
    return;
  }
  canvas.parentElement.hidden = false;
  if (empty) empty.hidden = true;
  if (state.charts.daily) state.charts.daily.destroy();
  // Days without requests are still days. Leaving them out made the gap
  // between two active days look like a single tall bar, so the calendar
  // range is filled with zero-height days.
  const days = fillDayRange(rows);
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--text-muted').trim() || '#77707f';
  const ok = styles.getPropertyValue('--ok').trim() || '#3e8e6c';
  const fail = styles.getPropertyValue('--fail').trim() || '#ff9a87';
  state.charts.daily = new Chart(canvas, {
    type: 'bar',
    data: {
      labels: days.map((row) => row.day),
      datasets: [
        { label: t('daily_ok'), data: days.map((row) => row.ok), backgroundColor: ok, borderRadius: 4, borderSkipped: false, maxBarThickness: 34, stack: 'requests' },
        { label: t('daily_fail'), data: days.map((row) => row.fail), backgroundColor: fail, borderRadius: 4, borderSkipped: false, maxBarThickness: 34, stack: 'requests' }
      ]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        x: {
          stacked: true,
          grid: { display: false },
          border: { display: false },
          // A filled day range can hold a fortnight of labels, which collide
          // on a phone. Dropping the year keeps the tick readable.
          ticks: {
            color: ink,
            font: { size: 10 },
            autoSkip: true,
            maxRotation: 0,
            callback: (value) => {
              const day = days[value]?.day || '';
              return day.length === 10 ? day.slice(5) : day;
            }
          }
        },
        y: { stacked: true, beginAtZero: true, grid: { color: 'rgba(128,128,128,0.12)' }, border: { display: false }, ticks: { color: ink, precision: 0, font: { size: 10 } } }
      },
      plugins: {
        legend: { display: true, position: 'bottom', labels: { color: ink, boxWidth: 10, boxHeight: 10, usePointStyle: true, pointStyle: 'rectRounded', padding: 14, font: { size: 11 } } },
        tooltip: { callbacks: { label: (ctx) => `${ctx.dataset.label}: ${ctx.parsed.y}` } }
      }
    }
  });
}

// Fills the gap between the first and last recorded day so the daily chart
// keeps an even day-per-slot spacing.
function fillDayRange(rows) {
  if (!rows.length) return [];
  const byDay = new Map(rows.map((row) => [row.day, row]));
  const start = new Date(`${rows[0].day}T00:00:00`);
  const end = new Date(`${rows[rows.length - 1].day}T00:00:00`);
  const out = [];
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const key = [
      cursor.getFullYear(),
      String(cursor.getMonth() + 1).padStart(2, '0'),
      String(cursor.getDate()).padStart(2, '0')
    ].join('-');
    out.push(byDay.get(key) || { day: key, ok: 0, fail: 0 });
  }
  return out;
}

// Maps a routed model id onto the family bucket the quota panel already
// uses, so the request mix and the quota breakdown talk about the same
// families.
function modelFamilyOf(modelId) {
  const id = String(modelId || '').toLowerCase();
  if (id.startsWith('claude')) return 'claude';
  if (id.includes('gemini-2.5-pro')) return 'gemini pro';
  if (id.startsWith('gemini')) return 'gemini flash';
  if (id.startsWith('gpt')) return 'gpt';
  return 'other';
}

// Distinct, evenly spaced hues for the request-mix doughnut. They are
// derived from the product palette rather than a default chart rainbow.
function mixPalette() {
  const styles = getComputedStyle(document.documentElement);
  const primary = styles.getPropertyValue('--primary').trim() || '#6c4dbb';
  const accent = styles.getPropertyValue('--accent-foreground').trim() || '#c9aef7';
  const ok = styles.getPropertyValue('--ok').trim() || '#3e8e6c';
  const warn = styles.getPropertyValue('--warn').trim() || '#c99a3a';
  const fail = styles.getPropertyValue('--fail').trim() || '#ff9a87';
  const info = styles.getPropertyValue('--text-muted').trim() || '#9e94b5';
  return [primary, accent, ok, warn, fail, info];
}

// The ranking card is a third of the page wide, so the axis label column
// is short. The model id is kept whole (a trimmed id hides which model a
// bar belongs to) and the tick font shrinks instead; the full id also stays
// in the tooltip.
function usageAxisLabel(modelId) {
  return String(modelId || '');
}

function renderUsageChart() {
  const summary = state.activity?.summary;
  const canvas = document.getElementById('usageChart');
  if (!canvas) return;
  const empty = document.getElementById('usageEmpty');
  if (!summary || !summary.total) {
    if (state.charts.usage) { state.charts.usage.destroy(); state.charts.usage = null; }
    canvas.parentElement.hidden = true;
    if (empty) empty.hidden = false;
    const stats = document.querySelector('.usage-stats');
    if (stats) stats.innerHTML = '';
    return;
  }
  canvas.parentElement.hidden = false;
  if (empty) empty.hidden = true;
  if (state.charts.usage) state.charts.usage.destroy();
  const styles = getComputedStyle(document.documentElement);
  const ink = styles.getPropertyValue('--text-muted').trim() || '#77707f';

  // The old line chart was one flat curve over model ids, so it carried no
  // shape worth reading. A ranked horizontal bar of requests per model
  // answers the real question: which models are actually used.
  // The chart now lives in a third-width card, so a full model id no longer
  // fits the label column. The id is trimmed for the axis and kept whole in
  // the tooltip.
  const labels = summary.byModel.map((row) => usageAxisLabel(row.model));
  const fullLabels = summary.byModel.map((row) => row.model);
  const data = summary.byModel.map((row) => row.count);
  const primary = styles.getPropertyValue('--primary').trim() || '#6c4dbb';
  const accent = styles.getPropertyValue('--accent-foreground').trim() || '#c9aef7';

  state.charts.usage = new Chart(canvas, {
    type: 'bar',
    data: {
      labels,
      datasets: [{
        label: t('request_count'),
        data,
        valueLabel: { suffix: '' },
        backgroundColor: data.map((_, index) => (index === 0 ? primary : accent)),
        hoverBackgroundColor: primary,
        borderRadius: 4,
        borderSkipped: false,
        barThickness: 12,
        maxBarThickness: 16,
        categoryPercentage: 0.78,
        barPercentage: 0.84
      }]
    },
    options: {
      indexAxis: 'y',
      responsive: true,
      maintainAspectRatio: false,
      layout: { padding: { right: 44 } },
      scales: {
        x: { beginAtZero: true, grid: { color: 'rgba(128,128,128,0.12)' }, border: { display: false }, ticks: { color: ink, precision: 0, font: { size: 10 } } },
        y: { grid: { display: false }, border: { display: false }, ticks: { color: ink, autoSkip: false, padding: 4, font: { size: 9 } } }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          displayColors: false,
          callbacks: {
            title: (items) => fullLabels[items[0]?.dataIndex] || '',
            label: (ctx) => `${ctx.parsed.x} ${t('request_count')}`
          }
        }
      }
    }
  });

  const usageStats = document.querySelector('.usage-stats');
  if (usageStats) {
    usageStats.innerHTML = `
      <div><span class="muted small">${t('request_count')}</span><b>${summary.total}</b></div>
      <div><span class="muted small">${t('token_count')}</span><b>${Number(summary.totalTokens || 0).toLocaleString()}</b></div>
      <div><span class="muted small">${t('ok')}</span><b>${summary.ok}</b></div>
      <div><span class="muted small">${t('fail')}</span><b>${summary.fail}</b></div>`;
  }
}

/* ----------------------------- View Renderers ----------------------------- */

function requestBanner() {
  if (!state.verification) return '';
  if (state.verification.needsVerification) {
    return `<div class="panel verify-panel">
      <h2>${t('verify_title')}</h2>
      <p class="muted small" style="margin-bottom:14px">${t('verify_body')}</p>
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <button class="btn small-btn" onclick="openVerification()">${t('verify_open')}</button>
        <button class="btn btn-muted small-btn" onclick="recheckVerification(this)">${t('verify_check')}</button>
        <span class="badge badge-warn">${escapeHtml(state.verification.message || 'VALIDATION_REQUIRED')}</span>
      </div>
    </div>`;
  }
  return '';
}

/**
 * The banner that says out loud that the daemon is about to move.
 *
 * The rotation panel shows the distance to the switch line, but a block
 * below the fold is not a warning. This is at the top, in the warning
 * colours, and it names the account that is serving and the one that
 * takes over.
 *
 * A move that already happened is news rather than a warning, so it is
 * shown once and then it is gone.
 */
function rotationBanner() {
  const notice = state.rotationNotice;
  if (!notice || notice.ok === false) return '';

  if (notice.switchedTo) {
    return `
      <div class="panel verify-panel">
        <h2>${escapeHtml(t('rotation_notice_moved_title'))}</h2>
        <p class="muted small" style="margin-bottom:10px;">${escapeHtml(t('rotation_notice_moved_body'))}</p>
        <span class="badge badge-warn">${escapeHtml(notice.switchedTo)}</span>
      </div>
    `;
  }

  if (notice.switchDue !== true) return '';

  const standby = notice.standby ? ` · ${escapeHtml(t('rotation_notice_standby'))}: ${escapeHtml(notice.standby)}` : '';

  return `
    <div class="panel verify-panel">
      <h2>${escapeHtml(t('rotation_notice_due_title'))}</h2>
      <p class="muted small" style="margin-bottom:10px;">${escapeHtml(t('rotation_notice_due_body'))}</p>
      <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
        <span class="badge badge-warn">${escapeHtml(t('rotation_notice_active'))}: ${escapeHtml(notice.active || '-')}</span>
        ${standby ? `<span class="badge badge-soft">${standby}</span>` : ''}
      </div>
    </div>
  `;
}

function noticeBanner() {
  const notices = state.status?.notices || [];
  if (!notices.length) return '';
  return `<details class="panel notice-panel notice-accordion">
    <summary>${t('policy_title')} <span class="badge badge-soft">${notices.length}</span></summary>
    <div class="notice-accordion-body">
      ${notices.map((n) => `<p class="small" style="margin-bottom:8px"><b>${escapeHtml(n.title || 'Notice')}</b> — ${escapeHtml(n.text)}</p>`).join('')}
    </div>
  </details>`;
}

function quotaCell(model) {
  if (model.quotaPercent === null || model.quotaPercent === undefined) {
    return `<span class="badge badge-soft">${model.disabled ? t('disabled_tag') : 'Pro Plan'}</span>`;
  }
  const tone = model.quotaPercent > 50 ? 'ok' : model.quotaPercent > 15 ? 'warn' : 'fail';
  return `<div class="quota-cell"><div class="quota-track"><div class="quota-fill tone-${tone}" style="width:${model.quotaPercent}%"></div></div><span>${model.quotaPercent}%</span></div>`;
}

function accountRows(accounts) {
  if (!accounts.length) return `<tr><td colspan="7" class="muted">${t('no_accounts')}</td></tr>`;
  const activeIdx = state.status?.activeIndex ?? 0;
  const now = Date.now();
  // The vault knows which accounts exist and what state they are in. The
  // daemon knows the live quota. The row needs both, so the daemon's numbers
  // are looked up by address.
  const liveQuota = liveQuotaByEmail();
  const quotaAge = swapQuotaAgeState();
  return accounts.map((a, i) => {
    const isActive = i === activeIdx;
    const live = liveQuota.get(a.email || '') || null;
    let healthBadge = `<span class="badge ${a.enabled ? 'badge-ok' : 'badge-fail'}">${a.enabled ? t('enabled') : t('disabled')}</span>`;
    if (a.statusState === 'suspended' || a.blockedReason === 'TOS_VIOLATION') {
      healthBadge = `<span class="badge badge-fail" title="Google disabled this account for a Terms of Service violation">${t('status_suspended_badge')}</span>`;
    } else if (a.statusState === 'verify' || a.verificationRequired || a.blockedReason === 'VALIDATION_REQUIRED') {
      healthBadge = `<span class="badge badge-fail" title="Google verification required">${t('status_verify_badge')}</span>`;
    } else if (a.coolingDownUntil && a.coolingDownUntil > now) {
      const mins = Math.ceil((a.coolingDownUntil - now) / 60000);
      healthBadge = `<span class="badge badge-warn" title="Cooldown until reset">Cooldown (${mins}m)</span>`;
    } else if (a.rateLimitResetTimes) {
      const activeResets = Object.entries(a.rateLimitResetTimes).filter(([, until]) => typeof until === 'number' && until > now);
      if (activeResets.length) {
        const maxUntil = Math.max(...activeResets.map(([, u]) => u));
        const mins = Math.ceil((maxUntil - now) / 60000);
        healthBadge = `<span class="badge badge-warn" title="Rate-limited: ${activeResets.map(([m]) => m).join(', ')}">Rate-Limited (${mins}m)</span>`;
      }
    }
    const tierBadge = `<span class="badge badge-soft">${escapeHtml(a.tier || 'Starter Quota')}</span>`;
    // A paid account and a trial account both report the g1-pro-tier id, so
    // the tier id alone cannot say which one has the paid entitlements.
    // The checker resolves that from the tier name and reports it here.
    const subClass = a.subscriptionStatus || 'unknown';
    const subLabel = subClass === 'paid'
      ? t('subscription_paid')
      : subClass === 'trial'
        ? t('subscription_trial')
        : subClass === 'free'
          ? t('subscription_free')
          : t('subscription_unknown');
    const subTone = subClass === 'paid' ? 'badge-ok' : subClass === 'trial' ? 'badge-warn' : 'badge-soft';
    const subTitle = a.paidTier ? a.paidTier : t('subscription_unknown');
    const subBadge = `<span class="badge ${subTone}" title="${escapeHtml(subTitle)}" data-tier-class="${escapeHtml(a.tierClass || 'unknown')}">${subLabel}</span>`;
    // The live quota comes from the daemon. It may not be running, in which
    // case only the quota is unknown. The number is a cached snapshot, so a
    // stale one is shown with its age and a warn tone rather than as a fresh
    // reading: a 100% from a 14h-old cache must not read as live.
    const quotaTone = live && typeof live.remainingPct === 'number'
      ? (quotaAge.stale
          ? 'badge-warn'
          : live.remainingPct <= 5 ? 'badge-fail' : live.remainingPct <= 25 ? 'badge-warn' : 'badge-ok')
      : 'badge-soft';
    const quotaCell = live && typeof live.remainingPct === 'number'
      ? `<span class="badge ${quotaTone}" title="${escapeHtml(quotaAge.text)}">${live.remainingPct}%${quotaAge.stale && quotaAge.dur ? ` · ${quotaAge.dur}` : ''}</span>`
      : `<span class="badge badge-soft">${t('swap_quota_unknown')}</span>`;
    const email = a.email || 'unknown';
    return `<tr>
      <td><b>${escapeHtml(a.email || 'unknown')}</b> ${isActive ? `<span class="badge badge-ok">${t('active_badge')}</span>` : ''}</td>
      <td>${healthBadge}</td>
      <td>${tierBadge}</td>
      <td>${subBadge}</td>
      <td>${quotaCell}</td>
      <td><code>${escapeHtml(a.projectId || 'aicode-consumers')}</code></td>
      <td>
        ${!isActive && a.enabled && !a.verificationRequired ? `<button class="btn btn-muted small-btn" onclick="setActiveAccount(${i})">${t('set_active')}</button>` : ''}
        <button class="btn btn-muted small-btn" onclick="toggleAccountEnabled('${a.email}', ${!a.enabled})">${a.enabled ? 'Disable' : 'Enable'}</button>
        <button class="btn btn-muted small-btn" data-email="${escapeHtml(a.email || '')}" onclick="removeAccount(this.dataset.email)">${t('remove')}</button>
      </td>
    </tr>`;
  }).join('');
}

// The egress IP of an account is only meaningful once it was measured, and a
// shared address is worth flagging: Google can correlate accounts that leave
// from the same place.
// The egress address per account is gone: the agent makes the connection,
// so there is no per-account address for the dashboard to report. The proxy
// settings stay, because the legacy path still uses them.

// The egress measurement used to report the address novagravity used per
// account, and to warn when two accounts shared one. In the agent path the
// agent makes the connection, so there is no per-account address left to
// measure: the panel and the duplicate check are gone with it. The proxy
// settings stay, because the legacy path still routes through them.

// Which official client version the outbound requests report. A stale
// version is a free signal for upstream, so it is worth being able to see it.
function clientIdentityPanel() {
  const ua = state.userAgent || null;
  if (!ua || !ua.userAgent) {
    return `<div class="notice-panel-inline" id="client-identity" hidden>${t('client_identity_title')}</div>`;
  }
  const checked = ua.lastCheckAt
    ? new Date(ua.lastCheckAt).toLocaleString()
    : t('client_identity_never');
  return `
    <div class="notice-panel-inline" id="client-identity">
      <b>${t('client_identity_title')}</b>
      <p class="small" style="margin:6px 0 0">
        <code>${escapeHtml(ua.userAgent)}</code>
      </p>
      <p class="muted small" style="margin:4px 0 0">
        ${t('client_identity_checked')} ${escapeHtml(checked)} ·
        <button class="btn small-btn" onclick="refreshClientIdentity(this)">${t('client_identity_refresh')}</button>
      </p>
    </div>`;
}

async function refreshClientIdentity(btn) {
  if (btn) btn.disabled = true;
  try {
    const res = await getJson('/api/action/user-agent/refresh', { method: 'POST' });
    state.userAgent = res;
    renderContent();
  } catch (error) {
    state.userAgent = { error: error.message };
    renderContent();
  }
}

/**
 * The automatic-failover indicator.
 *
 * One strip at the top of the overview: whether automatic switching is on,
 * which account serves, how much quota it has left, and the last time an
 * account was moved automatically.
 *
 * The daemon and the request path can both move an account, and they can
 * disagree. The daemon only moves the agent panes it supervises, and the
 * supervisor needs a helper binary that may not be installed. So the strip
 * says which of the two is actually doing the moving rather than letting
 * "auto-swap on" be read as "it will move".
 */
function swapBanner() {
  const swap = state.swapStatus;
  if (!swap || !swap.available) return '';

  const policy = state.quotaPolicy || {};
  const live = policy.live || {};
  const autoOn = policy.autoSwap?.enabled === true;
  const supervised = live.supervisorActive === true;

  const active = (swap.accounts || []).find((account) => account.active) || null;
  const pools = (active?.pools || []).filter((pool) => typeof pool.remaining_pct === 'number');
  const lowest = pools.length ? Math.min(...pools.map((pool) => pool.remaining_pct)) : null;
  // Several families have a five-hour window, and the one that binds is the
  // one with the least left - showing the first one would name the window
  // that is not holding the request back.
  const fiveHour = pools
    .filter((pool) => String(pool?.window || pool?.id || '').includes('5h'))
    .sort((a, b) => a.remaining_pct - b.remaining_pct)[0] || null;

  // The last move the request path made on its own, recorded in the audit
  // log with the reason it moved.
  const last = (state.activity?.entries || []).find((entry) => entry?.quotaFallback) || null;

  const tone = lowest === null ? 'soft' : lowest > 50 ? 'ok' : lowest > 15 ? 'warn' : 'fail';

  return `
    <div class="panel swap-banner" id="swapBanner">
      <div class="swap-banner-row">
        <span class="badge ${autoOn ? 'badge-ok' : 'badge-soft'}">${autoOn ? t('auto_swap_on') : t('auto_swap_off')}</span>
        ${autoOn && !supervised ? `<span class="badge badge-warn">${t('auto_swap_unsupervised')}</span>` : ''}
        <span class="muted small">${t('auto_swap_active')}: <b>${escapeHtml(swap.active || '-')}</b></span>
        ${lowest === null ? '' : `<span class="badge badge-${tone}">${t('auto_swap_lowest')}: ${Math.round(lowest)}%</span>`}
        ${fiveHour && typeof fiveHour.remaining_pct === 'number'
          ? `<span class="muted small">5h: <b>${Math.round(fiveHour.remaining_pct)}%</b>${fiveHour.reset_at ? ` &middot; ${t('auto_swap_resets')} ${new Date(fiveHour.reset_at).toLocaleString()}` : ''}</span>`
          : ''}
      </div>
      ${last
        ? `<p class="muted small" style="margin-top:8px;">${t('auto_swap_last_move')}: <b>${escapeHtml(last.quotaFallback.from || '-')}</b> &rarr; <b>${escapeHtml(last.quotaFallback.to || '-')}</b> &middot; ${new Date(last.at).toLocaleString()}</p>`
        : ''}
    </div>
  `;
}

function renderOverview() {
  const groups = state.status?.quotaGroups || [];
  const weekly = state.status?.weeklyQuota || {};
  const weeklyGroups = [
    ['gemini_weekly', weekly.gemini_weekly],
    ['third_party_weekly', weekly.third_party_weekly]
  ].filter(([, value]) => value && typeof value.remainingFraction === 'number');
  const allAtFullQuota = groups.length > 0 && groups.every((g) => (g.remainingFraction ?? 0) >= 0.999);
  const lowestQuotaPercent = groups.length ? Math.min(...groups.map((g) => Math.round((g.remainingFraction ?? 0) * 100))) : null;
  const rateHint = groups.length
    ? `<p class="muted small quota-hint">${allAtFullQuota ? t('rate_all_full') : t('rate_partial')}</p>`
    : '';
  const accountLabel = state.status?.account
    ? `${escapeHtml(state.status.account)} · ${escapeHtml(state.status.projectId || '')}`
    : t('rate_account_unknown');
  const snapshotLabel = state.status?.generatedAt
    ? `${t('rate_generated_at')} ${new Date(state.status.generatedAt).toLocaleString()}`
    : t('quota_never');
  return `
    ${swapBanner()}
    ${rotationBanner()}
    ${requestBanner()}
    ${noticeBanner()}
    <div class="overview-charts-grid">      <section class="panel overview-chart-card">
        <h2>${t('mix_title')}</h2>
        <p class="muted small" style="margin-bottom:16px">${t('mix_sub')}</p>
        <div class="mix-layout">
          <div class="mix-chart-wrap">
            <canvas id="mixChart"></canvas>
            <div class="mix-centre"><b id="mixTotal">0</b><span>${t('request_count')}</span></div>
          </div>
          <div id="mixLegend" class="quota-legend mix-legend"></div>
        </div>
        <p id="mixEmpty" class="muted small" hidden>${t('mix_empty')}</p>
      </section>
      <section class="panel overview-chart-card">
        <h2>${t('daily_title')}</h2>
        <p class="muted small" style="margin-bottom:16px">${t('daily_sub')}</p>
        <div class="daily-chart-wrap"><canvas id="dailyChart"></canvas></div>
        <p id="dailyEmpty" class="muted small" hidden>${t('daily_empty')}</p>
      </section>
      <section class="panel overview-chart-card">
        <h2>${t('usage_title')}</h2>
        <p class="muted small" style="margin-bottom:12px">${t('usage_sub')}</p>
        <div class="chart-wrap chart-wrap-tall"><canvas id="usageChart"></canvas></div>
        <p id="usageEmpty" class="muted" hidden>${t('usage_empty')}</p>
        <div class="usage-stats">
          <div><span class="muted small">${t('request_count')}</span><b>${state.activity?.summary?.total ?? 0}</b></div>
          <div><span class="muted small">${t('token_count')}</span><b>${Number(state.activity?.summary?.totalTokens ?? 0).toLocaleString()}</b></div>
          <div><span class="muted small">${t('ok')}</span><b>${state.activity?.summary?.ok ?? 0}</b></div>
          <div><span class="muted small">${t('fail')}</span><b>${state.activity?.summary?.fail ?? 0}</b></div>
        </div>
      </section>
    </div>
    `;
}

/**
 * The quota panel: the two windows plus the per-model list.
 *
 * It lives on the models page, next to the catalog it describes. The
 * overview keeps the counters and the charts, which answer "how busy is
 * this" at a glance; the quota detail belongs with the model list.
 */
function renderQuotaPanel() {
  const groups = state.status?.quotaGroups || [];
  const weekly = state.status?.weeklyQuota || {};
  const allAtFullQuota = groups.length > 0 && groups.every((g) => (g.remainingFraction ?? 1) >= 0.999);
  const lowest = groups
    .filter((g) => Number.isFinite(g.remainingFraction))
    .sort((a, b) => a.remainingFraction - b.remainingFraction)[0];
  const lowestQuotaPercent = lowest ? Math.round(lowest.remainingFraction * 100) : null;

  const accountLabel = state.status?.account
    ? `${escapeHtml(state.status.account)} · ${escapeHtml(state.status.projectId || '')}`
    : t('rate_account_unknown');
  const snapshotLabel = state.status?.generatedAt
    ? `${t('rate_generated_at')} ${new Date(state.status.generatedAt).toLocaleString()}`
    : t('quota_never');
  const rateHint = state.status?.quotaWarnings?.length
    ? `<p class="muted small quota-hint">${escapeHtml(state.status.quotaWarnings.join(' · '))}</p>`
    : '';

  return `
<div class="panel">
      <h2 class="with-sub">
        <span>${t('rate_title')}</span>
        <div class="panel-actions">
          <button class="btn btn-muted small-btn" onclick="refreshCatalog(this)">${t('refresh_models')}</button>
          <button class="btn btn-muted small-btn" onclick="refreshRateLimits(this)">${t('gateway_refresh')}</button>
        </div>
      </h2>
      <p class="muted small" style="margin-bottom:4px">${t('rate_sub')}</p>
      <p class="muted small" style="margin-bottom:16px" data-quota-account="1">
        <span class="badge badge-soft">${t('rate_account_sub')} ${accountLabel}</span>
        <span class="badge ${quotaAgeState().stale ? 'badge-warn' : 'badge-soft'}" data-quota-snapshot-time="1">${snapshotLabel}</span>
      </p>
      <div class="quota-overview-grid" data-quota-panel="1">
        <section class="quota-section quota-section-weekly" aria-labelledby="quotaWeeklyHeading">
          <h3 id="quotaWeeklyHeading">${t('weekly_title')}</h3>
          <p class="muted small quota-section-sub">${t('quota_weekly_caption')}</p>
          <div class="quota-chart-wrap quota-chart-wrap-sm"><canvas id="weeklyChart"></canvas></div>
          <p id="weeklyEmpty" class="muted small" hidden>${t('quota_no_weekly')}</p>
          <div id="weeklyLegend" class="quota-legend"></div>
          <p id="weeklyHint" class="muted small quota-hint"></p>
        </section>
        <section class="quota-section quota-section-fivehour" aria-labelledby="quotaFiveHourHeading">
          <h3 id="quotaFiveHourHeading">${t('quota_5h_caption')}</h3>
          <p class="muted small quota-section-sub">${allAtFullQuota ? t('quota_5h_full') : t('quota_5h_mixed')}${lowestQuotaPercent !== null && !allAtFullQuota ? ` · ${t('quota_lowest')} ${lowestQuotaPercent}%` : ''}</p>
          <div class="quota-chart-wrap"><canvas id="rateChart"></canvas></div>
          <p id="rateEmpty" class="muted small" hidden>${t('rate_empty')}</p>
          <div id="rateLegend" class="quota-legend" data-quota-model-list="1"></div>
          <p class="muted small quota-note">${t('quota_notice')}</p>
          ${rateHint}
        </section>
      </div>
    </div>
    `;
}

/**
 * The daemon's live quota, by account address.
 *
 * The vault knows which accounts exist and what state they are in; the
 * daemon knows the quota. Neither alone is enough, so the row reads both.
 */
function liveQuotaByEmail() {
  const map = new Map();
  for (const account of state.swapStatus?.accounts || []) {
    if (!account?.email) continue;
    map.set(account.email, account);
  }
  return map;
}

function renderSwapPanel() {
  const swap = state.swapStatus;
  if (!swap || !swap.available) {
    return `
      <div class="panel" id="swapPanel">
        <h2 class="with-sub"><span>${t('swap_title')}</span></h2>
        <p class="muted small">${t('swap_unavailable')}</p>
      </div>
    `;
  }

  const events = (swap.events || []).slice(0, 8).map((event) => {
    const when = event.at ? new Date(event.at).toLocaleString() : '';
    return `<tr>
        <td class="muted small">${escapeHtml(when)}</td>
        <td>${escapeHtml(event.kind || 'switch')}</td>
        <td>${escapeHtml(event.email || '')}</td>
      </tr>`;
  }).join('');

  return `
    <div class="panel" id="swapPanel">
      <h2 class="with-sub">
        <span>${t('swap_log_title')}</span>
        <div class="panel-actions">
          <button class="btn small-btn" onclick="refreshSwapStatus(this)">${t('swap_refresh')}</button>
        </div>
      </h2>
      <p class="muted small" style="margin-bottom:12px;">
        ${t('swap_active_label')}: <b>${escapeHtml(swap.active || t('subscription_unknown'))}</b>
        · ${t('swap_paid_accounts')}: <b>${swap.paidCount ?? 0}</b>
        · ${t('swap_trial_accounts')}: <b>${swap.trialCount ?? 0}</b>
      </p>
      <div class="table-scroll"><table id="swapLog">
        <thead><tr><th>${t('swap_log_time')}</th><th>${t('swap_log_kind')}</th><th>${t('email')}</th></tr></thead>
        <tbody>${events || `<tr><td colspan="3" class="muted small">${t('swap_no_events')}</td></tr>`}</tbody>
      </table></div>
      ${renderQuotaPolicy()}
      ${renderAccountQuota()}
    </div>
  `;
}

/**
 * The quota policy panel.
 *
 * Two switches, and the point of the panel is the difference between them:
 * spending the AI credits stays on one account, switching accounts does
 * not. The panel says that in words rather than leaving it to be inferred.
 */
function renderQuotaPolicy() {
  const policy = state.quotaPolicy;
  if (!policy) return '';

  const credits = policy.aiCredits || {};
  const swap = policy.autoSwap || {};
  const live = policy.live || {};

  return `
    <div class="panel" id="quotaPolicyPanel">
      <h2 class="with-sub"><span>${t('quota_policy_title')}</span></h2>
      <p class="muted small">${escapeHtml(t('quota_policy_note'))}</p>

      <div class="form-col" style="margin-top:12px; gap:14px;">
        <label class="check" style="align-items:flex-start;">
          <input type="checkbox" id="quotaPolicyCredits" ${credits.enabled ? 'checked' : ''}>
          <span>
            <b style="color:var(--text);">${escapeHtml(t('quota_policy_credits'))}</b>
            <span class="muted small" style="display:block;">${escapeHtml(t('quota_policy_credits_note'))}</span>
          </span>
        </label>

        <label class="check" style="align-items:flex-start;">
          <input type="checkbox" id="quotaPolicyAutoSwap" ${swap.enabled ? 'checked' : ''}>
          <span>
            <b style="color:var(--text);">${escapeHtml(t('quota_policy_autoswap'))}</b>
            <span class="muted small" style="display:block;">${escapeHtml(t('quota_policy_autoswap_note'))}</span>
          </span>
        </label>
      </div>

      <div class="panel-actions" style="margin-top:12px;">
        <button class="btn" id="quotaPolicySave" onclick="saveQuotaPolicy(this)">${t('quota_policy_save')}</button>
        <span class="muted small">${escapeHtml(t('quota_policy_file'))}: <code>${escapeHtml(credits.path || '')}</code></span>
      </div>
      <div class="muted small" style="margin-top:6px;">
        ${swap.enabled
          ? `<span class="badge badge-soft">${escapeHtml(t('quota_policy_enabled'))}</span>`
          : `<span class="badge badge-soft">${escapeHtml(t('quota_policy_disabled'))}</span>`}
        ${live.autoSwapEnabled === true && !swap.enabled
          ? `<span class="muted small"> &middot; ${escapeHtml(t('quota_policy_pending'))}</span>`
          : ''}
      </div>

      <div class="muted small" style="margin-top:12px;">
        <b>${escapeHtml(t('quota_policy_balance'))}:</b>
        ${balanceText()}
      </div>
    </div>
    ${renderCreditBalances()}
    ${renderRotation()}
  `;
}

/**
 * Who is serving now, and who takes over.
 *
 * The point of this panel is that the switching is visible without reading
 * a log: which account serves, how far it is from the line where the
 * daemon moves, and which account it would move to. The standby is worked
 * out from the daemon's own rule, so it is the account the daemon would
 * pick rather than a guess.
 */
function renderRotation() {
  const rotation = state.rotationState;
  if (!rotation) return '';

  // A sticky keyring pin freezes rotation whatever the daemon swaps to, so the
  // warning shows in every branch - even when the daemon itself looks healthy.
  const keyringWarn = rotation.keyring?.stuck
    ? `<div class="small" style="margin-top:10px; padding:8px 10px; border:1px solid var(--destructive); border-radius:8px; color:var(--destructive);">
         <b>${escapeHtml(t('rotation_keyring_stuck'))}</b>
         <div class="muted small" style="margin-top:4px;">${escapeHtml(rotation.keyring.hint || '')}</div>
       </div>`
    : '';

  if (rotation.ok === false) {
    return `
      <div class="panel" id="rotationPanel">
        <h2 class="with-sub"><span>${t('rotation_title')}</span></h2>
        ${keyringWarn}
        <p class="muted small">${escapeHtml(rotation.error || t('swap_unavailable'))}</p>
      </div>
    `;
  }

  const active = rotation.active;
  const standby = rotation.standby;
  const policy = rotation.policy || {};

  if (!policy.enabled) {
    return `
      <div class="panel" id="rotationPanel">
        <h2 class="with-sub"><span>${t('rotation_title')}</span></h2>
        ${keyringWarn}
        <p class="muted small">${escapeHtml(t('rotation_off'))}</p>
      </div>
    `;
  }

  const switchLine = `${rotation.switchAtPct}%`;
  const due = rotation.switchDue === true;

  const gapText = due
    ? `<span style="color:var(--destructive);">${escapeHtml(t('rotation_due'))}</span>`
    : `${escapeHtml(t('rotation_gap'))}: <b>${rotation.gapToSwitchPct}%</b>`;

  const candidateRows = (rotation.candidates || []).map((candidate) => `
    <tr>
      <td>${escapeHtml(candidate.email || '')}</td>
      <td>${escapeHtml(candidate.group || '')}</td>
      <td>${candidate.remainingPct === null ? '-' : candidate.remainingPct + '%'}</td>
    </tr>
  `).join('');

  return `
    <div class="panel" id="rotationPanel">
      <h2 class="with-sub"><span>${t('rotation_title')}</span></h2>
      ${keyringWarn}
      <p class="muted small">${escapeHtml(t('rotation_note'))}</p>

      <div class="form-col" style="margin-top:12px; gap:8px;">
        <div>
          <span class="muted small">${escapeHtml(t('rotation_serving'))}:</span>
          <b>${escapeHtml(active?.email || '-')}</b>
          ${active?.group ? `<span class="muted small"> &middot; ${escapeHtml(active.group)} &middot; ${active.remainingPct}%</span>` : ''}
        </div>
        <div>
          <span class="muted small">${escapeHtml(t('rotation_standby'))}:</span>
          ${standby
            ? `<b>${escapeHtml(standby.email)}</b> <span class="muted small">${escapeHtml(standby.group)} &middot; ${standby.remainingPct}%</span>`
            : `<span class="muted small">${escapeHtml(t('rotation_none'))}</span>`}
        </div>
        <div>
          <span class="muted small">${escapeHtml(t('rotation_switch_at'))}:</span>
          <b>${escapeHtml(switchLine)}</b>
          <span class="muted small"> &middot; ${gapText}</span>
        </div>
      </div>

      ${candidateRows ? `
        <div class="muted small" style="margin-top:14px;">${escapeHtml(t('rotation_candidates'))}</div>
        <div class="table-scroll" style="margin-top:6px;"><table>
          <thead><tr><th>${t('email')}</th><th>${t('quota_policy_balance')}</th><th>${t('quota_policy_remaining')}</th></tr></thead>
          <tbody>${candidateRows}</tbody>
        </table></div>
      ` : ''}
    </div>
  `;
}

/**
 * The credit balance of every account.
 *
 * Reading them moves the daemon, so the button says so and the panel
 * reports where the daemon was put back. The balances are cached, so the
 * panel shows what is known without moving anything.
 */
function renderCreditBalances() {
  const balances = state.creditBalances;

  if (!balances) {
    return `
      <div class="panel" id="creditBalancesPanel">
        <h2 class="with-sub"><span>${t('quota_policy_balances_title')}</span></h2>
        <p class="muted small">${escapeHtml(t('quota_policy_balances_note'))}</p>
        <div class="panel-actions" style="margin-top:10px;">
          <button class="btn small-btn" id="creditBalancesBtn" onclick="readAllCreditBalances(this)">${escapeHtml(t('quota_policy_balances_refresh'))}</button>
        </div>
      </div>
    `;
  }

  const rows = balances.balances.map((entry) => {
    const remaining = typeof entry.remainingCredits === 'number' ? entry.remainingCredits : null;
    const value = entry.error
      ? `<span class="muted small">${escapeHtml(t('quota_policy_balances_failed'))}</span>`
      : remaining === null
        ? `<span class="muted small">-</span>`
        : remaining === 0
          ? `<span class="muted small">${escapeHtml(t('quota_policy_balances_none'))}</span>`
          : `<b>${remaining}</b>`;
    const mark = entry.cached
      ? `<span class="muted small">${escapeHtml(t('quota_policy_balances_cached'))}</span>`
      : `<span class="muted small">${escapeHtml(t('quota_policy_balances_read'))}</span>`;

    return `
      <tr>
        <td>${escapeHtml(entry.email || '')}</td>
        <td>${value}</td>
        <td>${mark}</td>
      </tr>
    `;
  }).join('');

  const restored = balances.restoredTo
    ? `<div class="muted small" style="margin-top:8px;">${escapeHtml(t('quota_policy_balances_restored'))} <b>${escapeHtml(balances.restoredTo)}</b></div>`
    : '';

  return `
    <div class="panel" id="creditBalancesPanel">
      <h2 class="with-sub"><span>${t('quota_policy_balances_title')}</span></h2>
      <p class="muted small">${escapeHtml(t('quota_policy_balances_note'))}</p>
      <div class="panel-actions" style="margin-top:10px;">
        <button class="btn small-btn" id="creditBalancesBtn" onclick="readAllCreditBalances(this)">${escapeHtml(t('quota_policy_balances_refresh'))}</button>
      </div>
      <div class="table-scroll" style="margin-top:10px;"><table>
        <thead><tr><th>${t('email')}</th><th>${t('quota_policy_balance')}</th><th></th></tr></thead>
        <tbody>${rows || `<tr><td colspan="3" class="muted small">-</td></tr>`}</tbody>
      </table></div>
      ${restored}
    </div>
  `;
}

async function readAllCreditBalances(btn) {
  if (btn) {
    btn.disabled = true;
    btn.textContent = t('quota_policy_balances_reading');
  }

  const res = await fetch('/api/action/credit-balances?force=1', {
    method: 'GET',
    headers: { 'Content-Type': 'application/json' }
  });

  const data = await res.json().catch(() => ({}));

  state.creditBalances = data;
  renderContent();

  if (res.ok && data.ok === false) {
    alert(data.error || 'HTTP ' + res.status);
  }
}

/**
 * The credit balance, as one line.
 *
 * A balance of zero is the state that matters: the switch is on, but
 * there is nothing behind it, so a plan that runs out still stops. That
 * deserves to be said plainly rather than shown as a number.
 */
function balanceText() {
  const balance = state.creditBalance;

  if (!balance) return escapeHtml(t('quota_policy_balance_error'));

  if (balance.available === false) {
    return escapeHtml(`${t('quota_policy_balance_error')}: ${balance.error || ''}`);
  }

  const remaining = typeof balance.remainingCredits === 'number' ? balance.remainingCredits : null;
  const account = balance.account ? ` ${t('quota_policy_balance_account')} ${balance.account}` : '';

  if (remaining === null) return escapeHtml(t('quota_policy_balance_error'));
  if (remaining === 0) return escapeHtml(`${t('quota_policy_balance_none')}${account}`);

  return escapeHtml(`${remaining}${account}`);
}

/**
 * The quota of every account, as the daemon reports it.
 *
 * The daemon polls each account, so this needs no request to Google and no
 * manual refresh per account. That was the complaint: six accounts, six
 * refreshes, every time.
 */
function renderAccountQuota() {
  const swap = state.swapStatus;
  const accounts = (swap?.accounts || []).filter((account) => account?.email);
  if (!accounts.length) return '';

  const rows = accounts.map((account) => {
    const pools = Array.isArray(account.pools) ? account.pools : [];
    if (!pools.length) {
      return `
        <tr>
          <td>${escapeHtml(account.email)}</td>
          <td colspan="4" class="muted small">${escapeHtml(t('account_quota_no_pools'))}</td>
        </tr>
      `;
    }

    const cells = pools.map((pool) => {
      const remaining = typeof pool.remaining_pct === 'number' ? pool.remaining_pct : null;
      const label = pool.label || pool.id || '';
      const reset = pool.reset_at ? String(pool.reset_at).slice(0, 16).replace('T', ' ') : '';
      const low = remaining !== null && remaining <= 20;
      return `
        <td>
          <div>${escapeHtml(label)}</div>
          <div class="${low ? '' : 'muted'} small" ${low ? 'style="color:var(--destructive);"' : ''}>
            ${escapeHtml(t('account_quota_remaining'))}: ${remaining === null ? '-' : remaining + '%'}
            ${reset ? ` &middot; ${escapeHtml(t('account_quota_reset'))} ${escapeHtml(reset)}` : ''}
          </div>
        </td>
      `;
    }).join('');

    return `
      <tr>
        <td>${escapeHtml(account.email)}${account.active ? ' <span class="badge badge-soft">Active</span>' : ''}</td>
        ${cells}
      </tr>
    `;
  }).join('');

  const columns = Math.max(
    4,
    ...accounts.map((account) => (Array.isArray(account.pools) ? account.pools.length : 0))
  );

  return `
    <div class="panel" id="accountQuotaPanel">
      <h2 class="with-sub"><span>${t('account_quota_title')}</span></h2>
      <p class="muted small">${escapeHtml(t('account_quota_note'))}</p>
      <div class="panel-actions" style="margin-top:10px;">
        <button class="btn small-btn" id="refreshAllQuotaBtn" onclick="refreshAllAccountQuota(this)">${escapeHtml(t('account_quota_refresh'))}</button>
      </div>
      <div class="table-scroll"><table>
        <thead><tr><th>${t('email')}</th><th colspan="${columns}">${t('account_quota_window')}</th></tr></thead>
        <tbody>${rows}</tbody>
      </table></div>
    </div>
  `;
}

async function refreshAllAccountQuota(btn) {
  if (btn) btn.disabled = true;

  const res = await fetch('/api/action/refresh-all-quota', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: '{}'
  });

  const data = await res.json().catch(() => ({}));

  if (btn) btn.disabled = false;

  if (!res.ok) {
    alert(`${t('account_quota_refresh_failed')}: ${data.error || `HTTP ${res.status}`}`);
    return;
  }

  // The daemon's answer carries the fresh pools, so the table updates from
  // it rather than from a second read of the daemon.
  if (state.swapStatus) {
    const accounts = data.accounts || [];
    if (accounts.length) {
      const map = new Map(accounts.map((account) => [account.email, account]));
      state.swapStatus.accounts = (state.swapStatus.accounts || []).map((account) =>
        map.get(account.email) ? { ...account, ...map.get(account.email) } : account
      );
    }
  }

  renderContent();
  alert(t('account_quota_refreshed'));
}

async function saveQuotaPolicy(btn) {
  if (btn) btn.disabled = true;

  const credits = document.getElementById('quotaPolicyCredits')?.checked === true;
  const autoSwap = document.getElementById('quotaPolicyAutoSwap')?.checked === true;

  const res = await fetch('/api/action/quota-policy', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ aiCredits: credits, autoSwap })
  });

  const data = await res.json().catch(() => ({}));

  if (btn) btn.disabled = false;

  if (!res.ok) {
    alert(`HTTP ${res.status}`);
    return;
  }

  state.quotaPolicy = data;
  renderContent();
  alert(t('quota_policy_saved'));
}

async function refreshSwapStatus(btn) {
  if (btn) btn.disabled = true;
  state.swapStatus = await getJson('/api/action/swap-status').catch(() => ({ ok: false, available: false }));
  if (btn) btn.disabled = false;
  renderContent();
}

function renderAccounts() {
  return `
    ${rotationBanner()}
    ${requestBanner()}
    <div class="panel">
      <h2 class="with-sub">
        <span>${t('accounts_title')} ${quotaAgeBadge()}</span>
        <div class="panel-actions">
          <button class="btn small-btn" onclick="probeAccounts(this)">${t('probe_accounts')}</button>
          <button class="btn small-btn" onclick="checkAccountStatuses(this)" title="${escapeHtml(t('status_check_note'))}">${t('status_check_btn')}</button>
          <button class="btn small-btn" onclick="startAddAccount()">${t('add_account')}</button>
        </div>
      </h2>
      <div class="notice-panel-inline">
        <div>Accounts registered in the OpenCode Antigravity Vault. The active primary account is used for outbound generation. Multi-account requests rotate automatically via the hybrid algorithm.</div>
        <div class="muted small" style="margin-top:4px;">${escapeHtml(t('status_check_note'))}</div>
      </div>
      ${clientIdentityPanel()}
      <div class="table-scroll"><table>
        <thead><tr><th>${t('email')}</th><th>${t('status')}</th><th>${t('tier')}</th><th>${t('subscription')}</th><th>${t('swap_quota')}</th><th>${t('project')}</th><th>${t('action')}</th></tr></thead>
        <tbody>${accountRows(state.status?.accounts || [])}</tbody>
      </table></div>
    </div>
    ${renderSwapPanel()}`;
}

// Quota bars come from models-cache.json. Show how old that snapshot is instead
// of letting a 30-hour-old number masquerade as live data.
function quotaAgeState() {
  const genAt = state.status?.generatedAt;
  if (!genAt) return { text: t('quota_never'), stale: true };
  const ms = Date.now() - Date.parse(genAt);
  if (!Number.isFinite(ms)) return { text: t('quota_never'), stale: true };
  const mins = Math.max(0, Math.floor(ms / 60000));
  const dur = mins < 1 ? '<1m' : mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  const stale = ms > 30 * 60_000;
  return { text: `${stale ? t('quota_stale') : t('quota_synced')} · ${dur}`, stale };
}

function quotaAgeBadge() {
  const st = quotaAgeState();
  const cls = st.stale ? 'badge-warn' : 'badge-soft';
  return `<span class="badge ${cls}" data-quota-age="1">${st.text}</span>`;
}

// The per-account quota badge is the daemon's cached number, taken at
// observed_at. The same treatment as the models-cache bars: show how old the
// snapshot is, so a 100% from a stale cache (the daemon refreshes on its own
// schedule) does not masquerade as live.
function swapQuotaAgeState() {
  const observedAt = state.swapStatus?.observedAt || null;
  if (!observedAt) return { text: t('quota_never'), stale: true, dur: '', observedAt: null };
  const ms = Date.now() - Date.parse(observedAt);
  if (!Number.isFinite(ms)) return { text: t('quota_never'), stale: true, dur: '', observedAt };
  const mins = Math.max(0, Math.floor(ms / 60000));
  const dur = mins < 1 ? '<1m' : mins < 60 ? `${mins}m` : `${Math.floor(mins / 60)}h ${mins % 60}m`;
  const stale = ms > 30 * 60_000;
  return { text: `${stale ? t('quota_stale') : t('quota_synced')} · ${dur}`, stale, dur, observedAt };
}

function renderModels() {
  const models = state.status?.models || [];
  const argon = models.find((m) => m.id === 'gemini-4-argon-disabled');
  const rows = models.map((m) => `
    <tr class="${m.disabled ? 'row-disabled' : ''}">
      <td><b>${escapeHtml(m.displayName)}</b><br><code class="tiny">${escapeHtml(m.id)}</code></td>
      <td><span class="badge badge-soft">${escapeHtml(familyLabel(m.family))}</span></td>
      <td>${m.maxTokens ? Number(m.maxTokens).toLocaleString() : '—'}</td>
      <td>${m.maxOutputTokens ? Number(m.maxOutputTokens).toLocaleString() : '—'}</td>
      <td>${quotaCell(m)}</td>
      <td class="small" data-reset-time="${m.resetTime || ''}">${m.resetTime ? resetText(m.resetTime) : '—'}</td>
      <td class="small">${m.notice ? `<span class="dot" title="${escapeHtml(m.notice)}">!</span>` : ''}</td>
      <td class="small">${m.servedBy ? `<code class="tiny">${escapeHtml(m.servedBy)}</code>` : '—'}</td>
    </tr>`).join('');

  return `
    ${noticeBanner()}
    ${argon ? `<div class="notice-panel-inline">${t('argon_notice')}</div>` : ''}
    <div class="panel">
      <h2 class="with-sub">
        <span>${t('model_catalog')} · ${models.filter((m) => !m.disabled).length} ${quotaAgeBadge()}</span>
        <div class="panel-actions">
          <button class="btn btn-muted small-btn" onclick="refreshCatalog(this)">${t('refresh_models')}</button>
        </div>
      </h2>
      <div class="table-scroll"><table>
        <thead><tr><th>${t('model_id')}</th><th>${t('family')}</th><th>${t('max_tokens')}</th><th>${t('output_tokens')}</th><th>${t('quota')}</th><th>${t('reset')}</th><th>${t('note')}</th><th>${t('served_by')}</th></tr></thead>
        <tbody>${rows || `<tr><td colspan="8" class="muted">${t('rate_empty')}</td></tr>`}</tbody>
      </table></div>
    </div>
    ${renderQuotaPanel()}`;
}

function renderPlayground() {
  const allModels = state.status?.models || [];
  const models = allModels.filter((m) => !m.disabled);
  const defaultModel = state.settings?.defaultModel;
  const modelOptions = models
    .map((m) => `<option value="${escapeHtml(m.id)}"${m.id === defaultModel ? ' selected' : ''}>${escapeHtml(m.displayName)} (${escapeHtml(m.id)})</option>`)
    .join('');
  return `
    ${requestBanner()}
    <div class="panel">
      <h2 class="with-sub">
        <span>${t('playground_title')}</span>
        <button class="btn btn-muted small-btn" onclick="refreshCatalog(this)">${t('refresh_models')}</button>
      </h2>
      <div class="notice-panel-inline">${t('quota_warning')}</div>
      <p class="muted small" style="margin:-8px 0 14px">${t('playground_pacing_note')}</p>
      <div class="form-col">
        <label for="pgModel">${t('target_model')}</label>
        <select id="pgModel">${modelOptions}</select>
        <label for="pgPrompt">${t('prompt')}</label>
        <textarea id="pgPrompt" rows="3">Reply with one word: OK</textarea>
        <label class="check"><input type="checkbox" id="pgConsent" onchange="syncConsentButton()"> ${t('consent')}</label>
        <div style="display:flex; gap:8px; flex-wrap:wrap;">
          <button class="btn" id="pgRun" onclick="runCheck()" disabled>${t('send_test')}</button>
          <button class="btn btn-muted" onclick="clearChat()">${t('chat_clear')}</button>
        </div>
      </div>
      <div id="pgThread" class="chat-col"><p class="muted small">${t('chat_empty')}</p></div>
    </div>`;
}

function renderActivity() {
  const entries = state.activity?.entries || [];
  const summary = state.activity?.summary || null;
  // The error body is kept whole on purpose (appeal_url and quotaResetTimeStamp
  // live deep inside it), so the cell shows a short head and hides the rest
  // behind a disclosure. Without this a single 429 turns one table row into
  // four thousand characters of raw JSON.
  const head = (text, limit = 160) => {
    const flat = String(text || '').replace(/\s+/g, ' ').trim();
    return flat.length > limit ? flat.slice(0, limit) : flat;
  };
  const rows = entries.map((e) => {
    const errText = e.error ? String(e.error) : '';
    const retries = e.upstreamTrace?.retries || [];
    const retry = retries.find((r) => r.upstreamStatus === 429);
    const kind = retry?.quota429Kind || '';
    const cooldown = Number.isFinite(retry?.cooldownMs)
      ? ` ${Math.round(retry.cooldownMs / 60000)} ${t('minutes')}`
      : '';
    const detail = errText
      ? `<br><details class="activity-detail"><summary class="muted tiny">${escapeHtml(head(errText))}${errText.length > 160 ? '…' : ''}</summary><pre class="activity-detail-body">${escapeHtml(errText)}</pre></details>`
      : '';
    const kindBadge = kind
      ? `<br><span class="badge badge-warn tiny">${escapeHtml(kind)}${escapeHtml(cooldown)}</span>`
      : '';
    // One client request is not one upstream request. A rotation sends the
    // request again on another account, and every rotation is recorded. The
    // column shows the real count so the request volume can be judged from
    // the table instead of guessed.
    const attempts = 1 + retries.length;
    const rotated = attempts > 1;
    const accountCell = e.account
      ? `<span class="small">${escapeHtml(e.account)}</span>${rotated ? `<br><span class="badge badge-warn tiny">${escapeHtml(t('activity_rotated'))}</span>` : ''}`
      : '<span class="muted small">—</span>';
    return `<tr>
    <td class="small nowrap">${escapeHtml(new Date(e.at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' }))}</td>
    <td class="nowrap">${escapeHtml(e.kind)}${e.model ? ` · <code class="tiny nowrap">${escapeHtml(e.model)}</code>` : ''}</td>
    <td>${accountCell}</td>
    <td class="small">${attempts}${rotated ? ` <span class="muted tiny">${escapeHtml(t('attempts'))}</span>` : ''}</td>
    <td><span class="badge ${e.ok ? 'badge-ok' : 'badge-fail'}">${e.ok ? t('ok') : t('fail')}</span>${e.status ? ` <span class="muted small">${e.status}</span>` : ''}${kindBadge}</td>
    <td class="small">${e.ms !== null && e.ms !== undefined ? `${e.ms} ms` : '—'}${detail}</td>
  </tr>`;
  }).join('');

  // The headline numbers are the real cost: how many upstream calls were
  // made, over how many accounts, and how many requests needed a rotation.
  const costLine = summary && Number.isFinite(summary.upstreamCalls)
    ? `<p class="muted small" style="margin-bottom:14px">
        ${t('activity_upstream_total')}: <b>${summary.upstreamCalls}</b> ·
        ${t('activity_accounts_used')}: <b>${summary.accountCount || 0}</b>
        ${summary.rotatedRequests ? ` · ${t('activity_rotated')}: <b>${summary.rotatedRequests}</b>` : ''}
      </p>`
    : '';

  return `<div class="panel">
    <h2 class="with-sub">
      <span>${t('activity_title')}</span>
      <button class="btn btn-muted small-btn" onclick="handleClearLogs()">${t('settings_clear_logs')}</button>
    </h2>
    <p class="muted small" style="margin-bottom:14px">${t('activity_note')}</p>
    ${costLine}
    <div class="table-scroll"><table>
      <thead><tr><th>${t('time')}</th><th>${t('event')}</th><th>${t('account')}</th><th>${t('attempts')}</th><th>${t('result')}</th><th>${t('latency')}</th></tr></thead>
      <tbody>${rows || `<tr><td colspan="6" class="muted">${t('usage_empty')}</td></tr>`}</tbody>
    </table></div>
  </div>`;
}

// The three proxy sources and what each one means for the accounts.
const EGRESS_PROXY_SOURCES = [
  { id: 'sticky-session', labelKey: 'egress_source_sticky', hintKey: 'egress_hint_sticky' },
  { id: 'rotating-shared', labelKey: 'egress_source_rotating', hintKey: 'egress_hint_rotating' },
  { id: 'per-account', labelKey: 'egress_source_per_account', hintKey: 'egress_hint_per_account' }
];

function egressProxySource() {
  const chosen = state.settings?.egressProxySource;
  return EGRESS_PROXY_SOURCES.some((s) => s.id === chosen) ? chosen : 'sticky-session';
}

function egressProxyHint(sourceId) {
  const source = EGRESS_PROXY_SOURCES.find((s) => s.id === sourceId);
  return source ? t(source.hintKey) : '';
}

function egressProxySourceLabel(sourceId = egressProxySource()) {
  const source = EGRESS_PROXY_SOURCES.find((s) => s.id === sourceId);
  return source ? t(source.labelKey) : sourceId;
}

// The minimum gap reads better in seconds than in milliseconds.
function formatGapMs(ms) {
  const value = Number(ms);
  if (!Number.isFinite(value) || value <= 0) return '—';
  if (value % 1000 === 0) return `${value / 1000} s`;
  return `${value} ms`;
}

function renderSettings() {
  const accounts = state.status?.accounts || [];
  const models = (state.status?.models || []).filter((m) => !m.disabled);
  const defModel = state.settings?.defaultModel || 'gemini-3.8-flash-high';
  const temp = state.settings?.temperature ?? 0.4;
  const maxTok = state.settings?.maxOutputTokens ?? 2048;
  // The backend owns the request budget, so the dashboard reads the numbers
  // instead of repeating them. The fallback is only here so the panel still
  // renders before the first settings response arrives.
  const BUDGET_LIMITS = state.settings?.budgetLimits || {
    maxPerMinute: 30,
    minGapMs: 1000,
    poolMaxPerMinute: 20
  };

  const plugin = state.settings?.pluginConfig || {};
  const rotStrat = plugin.account_selection_strategy || 'hybrid';
  const schedMode = plugin.scheduling_mode || 'balance';
  const softQuota = plugin.soft_quota_threshold_percent ?? 100;
  const switchFirst = plugin.switch_on_first_rate_limit !== false;

  return `
    <div class="panel">
      <h2>${t('settings_title')}</h2>
      <div class="kv" style="margin-bottom:20px;">
        <div><span class="muted">${t('app_name')}</span><b>novagravity</b></div>
        <div><span class="muted">${t('local_binding')}</span><b>127.0.0.1:7155 (headless)</b></div>
        <div><span class="muted">${t('integration')}</span><b>opencode-antigravity-auth v2.1.2</b></div>
        <div><span class="muted">${t('gateway')}</span><b>daily-cloudcode-pa.googleapis.com</b></div>
      </div>

      <div style="border-top:1px solid var(--border); padding-top:20px;">
        <h3 style="font-family:var(--display); font-size:16px; margin-bottom:12px; color:var(--primary);">${t('agent_pool_title')}</h3>
        <p class="muted small" style="margin:0 0 14px;">${t('agent_pool_note')}</p>
        <div class="kv">
          <div><span class="muted">${t('agent_pool_sessions')}</span><b>${escapeHtml(String(state.agentPool?.sessions ?? 0))}</b></div>
          <div><span class="muted">${t('agent_pool_max')}</span><b>${escapeHtml(String(state.agentPool?.maxSessions ?? '—'))}</b></div>
          <div><span class="muted">${t('agent_pool_idle')}</span><b>${escapeHtml(state.agentPool?.maxIdleMs ? Math.round(state.agentPool.maxIdleMs / 60000) + ' min' : '—')}</b></div>
        </div>
      </div>

      <div style="border-top:1px solid var(--border); padding-top:20px;">
        <h3 style="font-family:var(--display); font-size:16px; margin-bottom:16px; color:var(--primary);">${t('settings_budget_title')}</h3>
        <p class="muted small" style="margin:0 0 14px;">${t('settings_budget_note')}</p>
        <div class="form-col">
          <label>${t('settings_budget_per_account')}</label>
          <input type="number" id="setBudgetPerAccount" min="5" max="300" step="1" value="${escapeHtml(String(BUDGET_LIMITS.maxPerMinute))}">
          <label>${t('settings_budget_min_gap')}</label>
          <input type="number" id="setBudgetMinGap" min="0" max="60000" step="100" value="${escapeHtml(String(BUDGET_LIMITS.minGapMs))}">
          <label>${t('settings_budget_pool')}</label>
          <input type="number" id="setBudgetPool" min="5" max="300" step="1" value="${escapeHtml(String(BUDGET_LIMITS.poolMaxPerMinute))}">
        </div>
</div>

      <div style="border-top:1px solid var(--border); padding-top:20px;">
        <h3 style="font-family:var(--display); font-size:16px; margin-bottom:16px; color:var(--primary);">OpenCode Antigravity Rotation &amp; Scheduling</h3>
        
        <div class="form-col">
          <label>${t('settings_primary_acc')}</label>
          <select id="setPrimAcc" onchange="setActiveAccount(this.selectedIndex)">
            ${accounts.map((a, i) => `<option value="${i}" ${i === (state.status?.activeIndex ?? 0) ? 'selected' : ''}>${a.email} (${a.enabled ? 'Active' : 'Disabled'})</option>`).join('')}
          </select>

          <label>${t('settings_rot_strat')}</label>
          <select id="setRotStrat">
            <option value="hybrid" ${rotStrat === 'hybrid' ? 'selected' : ''}>hybrid (Health score + Token bucket + LRU - Recommended)</option>
            <option value="round-robin" ${rotStrat === 'round-robin' ? 'selected' : ''}>round-robin (Rotate evenly across all active accounts)</option>
            <option value="sticky" ${rotStrat === 'sticky' ? 'selected' : ''}>sticky (Stay on primary until full exhaustion)</option>
          </select>

          <label>${t('settings_sched_mode')}</label>
          <select id="setSchedMode">
            <option value="balance" ${schedMode === 'balance' ? 'selected' : ''}>${t('settings_sched_balance')}</option>
            <option value="cache_first" ${schedMode === 'cache_first' ? 'selected' : ''}>${t('settings_sched_cache')}</option>
            <option value="performance_first" ${schedMode === 'performance_first' ? 'selected' : ''}>${t('settings_sched_perf')}</option>
          </select>

          <label>${t('settings_soft_quota')}</label>
          <select id="setSoftQuota">
            <option value="100" ${softQuota === 100 ? 'selected' : ''}>100% (Use full quota without early artificial cutoff)</option>
            <option value="90" ${softQuota === 90 ? 'selected' : ''}>90% (Soft cooldown at 10% remaining)</option>
            <option value="80" ${softQuota === 80 ? 'selected' : ''}>80% (Soft cooldown at 20% remaining)</option>
          </select>

          <label class="check" style="margin-top:4px;">
            <input type="checkbox" id="setSwitchFirst" ${switchFirst ? 'checked' : ''}>
            ${t('settings_switch_first')}
          </label>
        </div>
      </div>

      <div style="border-top:1px solid var(--border); padding-top:20px; margin-top:16px;">
        <h3 style="font-family:var(--display); font-size:16px; margin-bottom:12px; color:var(--primary);">${t('egress_proxy_title')}</h3>
        <p class="muted small" style="margin-bottom:16px;">${t('egress_proxy_sub')}</p>

        <div class="form-col">
          <label>${t('egress_proxy_source')}</label>
          <select id="setEgressProxySource" onchange="document.getElementById('egressProxyHint').textContent = egressProxyHint(this.value)">
            ${EGRESS_PROXY_SOURCES.map((s) => `<option value="${s.id}" ${s.id === egressProxySource() ? 'selected' : ''}>${t(s.labelKey)}</option>`).join('')}
          </select>
          <p class="muted small" id="egressProxyHint" style="margin-top:-6px;">${egressProxyHint(egressProxySource())}</p>

          <label>${t('egress_proxy_url')}</label>
          <div class="form-row">
            <input type="text" id="setEgressProxyUrl" value="${escapeHtml(state.settings?.egressProxyUrl || 'http://127.0.0.1:8128')}" spellcheck="false" style="flex:1 1 260px;">
            <button class="btn btn-muted" onclick="checkEgressProxy(this)">${t('egress_check_proxy')}</button>
            <span id="egressProxyStatus"></span>
          </div>

          <label class="check" style="margin-top:4px;">
            <input type="checkbox" id="setEgressProxyRouting" ${state.settings?.egressProxyRouting ? 'checked' : ''} onchange="document.getElementById('egressRoutingHint').textContent = this.checked ? t('egress_routing_on') : t('egress_routing_off')">
            ${t('egress_routing_label')}
          </label>
          <p class="muted small" id="egressRoutingHint" style="margin-top:-6px;">${state.settings?.egressProxyRouting ? t('egress_routing_on') : t('egress_routing_off')}</p>
        </div>
      </div>

      <div style="border-top:1px solid var(--border); padding-top:20px; margin-top:20px;">
        <h3 style="font-family:var(--display); font-size:16px; margin-bottom:16px; color:var(--primary);">Dashboard &amp; Model Check Defaults</h3>
        
        <div class="form-col">
          <label>${t('settings_default_model')}</label>
          <select id="setDefModel">
            ${models.map((m) => `<option value="${m.id}" ${m.id === defModel ? 'selected' : ''}>${m.displayName} (${m.id})</option>`).join('')}
          </select>

          <label>${t('settings_temp')}: <span id="tempVal">${temp}</span></label>
          <input type="range" id="setTemp" min="0" max="1" step="0.05" value="${temp}" oninput="document.getElementById('tempVal').textContent = this.value">

          <label>${t('settings_max_tokens')}</label>
          <select id="setMaxTok">
            <option value="1024" ${maxTok === 1024 ? 'selected' : ''}>1,024 tokens</option>
            <option value="2048" ${maxTok === 2048 ? 'selected' : ''}>2,048 tokens</option>
            <option value="4096" ${maxTok === 4096 ? 'selected' : ''}>4,096 tokens</option>
            <option value="8192" ${maxTok === 8192 ? 'selected' : ''}>8,192 tokens</option>
          </select>

          <div style="display:flex; gap:10px; margin-top:12px;">
            <button class="btn" id="saveSettingsBtn" onclick="saveSettings()">${t('settings_save_btn')}</button>
            <button class="btn btn-danger" onclick="handleClearLogs()">${t('settings_clear_logs')}</button>
          </div>
        </div>
      </div>

      <div style="border-top:1px solid var(--border); padding-top:20px; margin-top:20px;">
        <h3 style="font-family:var(--display); font-size:16px; margin-bottom:12px; color:var(--primary);">${t('nine_router_title')}</h3>
        <p class="muted small" style="margin-bottom:16px;">${t('nine_router_sub')}</p>
        
        <div class="kv" style="margin-bottom:16px;">
          <div>
            <span class="muted">${t('status')}</span>
            <b><span class="badge ${state.nineRouter?.injected ? 'badge-ok' : 'badge-soft'}">${state.nineRouter?.injected ? t('nine_router_injected') : t('nine_router_not_injected')}</span></b>
          </div>
          <div><span class="muted">${t('nine_router_prefix')}</span><b><code>grav/*</code></b></div>
          <div><span class="muted">${t('nine_router_endpoint')}</span><b><code>http://127.0.0.1:7155/v1</code></b></div>
        </div>

        <div style="display:flex; gap:10px; flex-wrap:wrap;">
          ${!state.nineRouter?.injected
            ? `<button class="btn" onclick="handle9RouterInject(this)">${t('nine_router_btn_inject')}</button>`
            : `<button class="btn btn-danger" onclick="handle9RouterRemove(this)">${t('nine_router_btn_remove')}</button>`
          }
          <button class="btn btn-muted" onclick="handle9RouterTest(this)">${t('nine_router_btn_test')}</button>
        </div>
      </div>
    </div>`;
}

function renderContent() {
  const container = document.getElementById('pageContent');
  if (!container) return;

  const kpiRow = document.querySelector('.kpi-row');
  if (kpiRow) kpiRow.style.display = state.page === 'overview' ? 'grid' : 'none';

  if (state.page === 'overview') {
    container.innerHTML = renderOverview();
    // The canvases are re-created by the innerHTML swap, so the old Chart
    // instances point at detached nodes. Drop them and draw again.
    for (const key of ['rate', 'weekly', 'usage', 'mix', 'daily']) {
      if (state.charts[key]) { state.charts[key].destroy(); state.charts[key] = null; }
    }
    renderUsageChart();
    renderMixChart();
    renderDailyChart();
    return;
  }
  if (state.page === 'accounts') { container.innerHTML = renderAccounts(); return; }
  if (state.page === 'models') {
    container.innerHTML = renderModels();
    // The quota panel lives here now, next to the catalog it describes. Its
    // canvases are re-created by the innerHTML swap, so the old Chart
    // instances point at detached nodes. Drop them and draw again.
    for (const key of ['rate', 'weekly']) {
      if (state.charts[key]) { state.charts[key].destroy(); state.charts[key] = null; }
    }
    renderQuotaCharts();
    return;
  }
  if (state.page === 'playground') {
    container.innerHTML = renderPlayground();
    // A silent refresh re-renders this page; restore the cards from state
    // instead of wiping the conversation the user just ran.
    renderChatColumn();
    // The consent box starts empty every time the page is drawn, so the
    // button has to be told it is not ready yet.
    syncConsentButton();
    return;
  }
  if (state.page === 'activity') { container.innerHTML = renderActivity(); return; }
  if (state.page === 'settings') { container.innerHTML = renderSettings(); }
}

function switchPage(page) {
  if (!PAGE_IDS.includes(page)) return;
  state.page = page;
  document.querySelectorAll('#nav button').forEach((btn) => {
    btn.classList.toggle('on', btn.dataset.page === page);
  });
  renderContent();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

applyTranslations();
loadAll();
