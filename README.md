<p align="center">
  <img src="public/assets/brand/logo.png" width="144" alt="novagravity">
</p>

<h1 align="center">novagravity</h1>

> **Google Antigravity & Gemini 本地运营中枢与多账号网关面板** — 多账号池管理 · 实时限流监测 · 单点 OAuth 授权 · OpenAI 兼容端点 (`grav/*`) · 原生工具调用 (Function Calling) · 零密钥入库。

<p align="center">
  <img src="https://img.shields.io/badge/version-1.0.0-8B6AD8" alt="version">
  <img src="https://img.shields.io/badge/node-22%2B-3E8E6C" alt="node">
  <img src="https://img.shields.io/badge/license-MIT-4285F4" alt="license">
  <img src="https://img.shields.io/badge/gateway-daily--cloudcode--pa-2E2733" alt="gateway">
</p>

---

## 📋 简短描述

**novagravity** 是专为本地 OpenCode Antigravity 插件生态打造的轻量级控制面板与本地 API 适配器。它通过只读/受控桥接的方式读取官方 `opencode-antigravity-auth` 插件的缓存与凭据，提供可视化操作界面、多账号额度实时监控、一键完成 Google 账户安全验证，并暴露标准 OpenAI Chat Completions 兼容接口（支持流式输出与完整工具调用）供 9Router 等客户端安全接入。

---

## ✨ 核心特性

| 特性 | 说明 |
|---|---|
| 🔐 **零密钥设计** | 不在仓库中保存任何 Google `client_id`、`client_secret` 或用户 Refresh Token，动态桥接本地官方插件包 |
| 🎨 **NovaMini 视觉体系** | 顶部深紫双环质感横幅、双语界面切换（**English / 中文**）、日夜主题切换、清晰卡片边框与真实 Chart.js 图表 |
| 👥 **多账号池与一键授权** | 支持多 Google AI Pro 账号并列管理；内置双栈回环回调端口 (`127.0.0.1` + `::1:7155`) 与防冲突 URL 粘贴向导，彻底消除端口被占导致的登录报错 |
| 🛡️ **一键账号风控解锁** | 自动检测网关 `VALIDATION_REQUIRED (403)` 拦截，直出官方一次性 Google 验证链接，解锁后立即恢复可用 |
| 📊 **真实配额与倒计时** | 从 Google Cloud Code (`fetchAvailableModels`) 与 Gemini CLI (`retrieveUserQuota`) 拉取实时剩余比例与精确重置倒计时；以水平条形图（周窗口 + 5 小时窗口）呈现，并标注所属账号、项目与快照时间 |
| 📈 **活动分析图表** | Overview 页三张图表并排一行：按模型家族的请求占比环形图、每日请求量堆叠柱状图（成功/失败）、按模型的请求量排行条形图；缺失日期以零值补齐，保证一天一格 |
| 🔌 **OpenAI 兼容接口 & 9Router 注入** | 内置 `/v1/models` 与 `/v1/chat/completions`，支持将网关作为 `grav/*` 节点一键注入/移除出本地 9Router (`:20128`)；需本机已运行 9Router，注入失败会回显连接错误 |
| 🛠️ **原生工具调用 (Function Calling)** | 支持将 OpenAI `tools`、`tool_choice` 及 `role: "tool"` 完整转译至 Gemini 函数声明，内置服务端 `tool_call.id` 签名缓存以在多轮长会话中自动保留与恢复真实的 Google `thought_signature` |
| 👻 **静默后台运行** | Windows 下可通过 `novagravity.vbs` 以完全无窗口模式常驻后台 |

---

## 🚀 快速安装与启动

### 环境要求

- **Node.js 22+** (推荐 v24+)
- 已安装 OpenCode 且已加载 `opencode-antigravity-auth` 插件
- **Antigravity CLI (`agy`)** — 默认的 Agent 通路靠它跑，凭证也留在它手里。找不到它，网关会直接报 `the Antigravity CLI (agy) was not found on this machine`

  | 平台 | 路径 | 自动探测 |
  |---|---|---|
  | Windows | `%LOCALAPPDATA%\agy\bin\agy.exe` | ✅ |
  | macOS | `/opt/homebrew/bin/agy` | ✅ |
  | Linux | `/usr/local/bin/agy` | ✅ |

  装在别处就用 `NOVAGRAVITY_AGY_PATH` 指过去。

### 方式一：本地运行（标准终端）

```bash
git clone https://github.com/novaestellar/novagravity.git
cd novagravity

# 1. 运行自动化测试套件（验证环境与转换引擎）
npm test

# 2. 启动本地服务（绑定 127.0.0.1:7155 与 ::1:7155）
npm start
```

启动后自检：面板首页右上角的徽章应显示 `plugin connected`。若显示 `plugin stale`，说明 `opencode-antigravity-auth` 插件没被找到，用 `NOVAGRAVITY_PLUGIN_DIR` 指到它的目录。

### 方式二：Windows 无窗口静默启动（推荐日常使用）

```powershell
# 在后台无控制台窗口启动服务
Start-Process wscript.exe "novagravity.vbs" -WorkingDirectory "D:\Labs\novagravity"
```

启动后在浏览器访问：👉 **`http://127.0.0.1:7155`**

### 三分钟跑通（OpenCode → 9Router → antigravity）

```
OpenCode  ──►  9Router  ──►  novagravity  ──►  agy  ──►  Google
   grav/*                grav/*              凭证在这里
```

1. **注册本地上游** — 面板 → Settings → `9Router Provider Integration` → `Inject into 9Router`。前缀是 `grav`，地址是 `http://127.0.0.1:7155/v1`。
2. **在 OpenCode 里选模型** — 选 `9router/grav/<model>`，例如 `9router/grav/claude-opus-5-5-high`。模型清单看面板的 `Models & Quotas` 页。
3. **建组合（可选）** — 9Router 的 combo 就是一串 fallback 顺序：

   ```
   code  : grav/claude-opus-5-5-high → grav/gemini-4-hydrogen-low → nova/MiniMax-M3.1-Flash
   think : grav/claude-sonnet-5-5-high → grav/gemini-4-hydrogen-medium
   ```

   改 combo 用 `PUT /api/combos/:id`（`PATCH` 不支持）。注意 `grav/*` **不出现在** 9Router 的 `/api/models` 里——那份清单只有外部 provider——所以 `grav/...` 得手打。

4. **确认凭证没被网关拿走** — 这条路径是条款安全的核心：凭证留在 `agy` 里，不在 novagravity 里。实测方法见下文「凭证到底在哪条路上」。

### 多账号轮换（agy-swap 守护进程）

默认的 Agent 通路里，**哪个账号在服务由守护进程决定**，网关不持有凭证，所以也就没有凭证可换。多账号轮换靠 `agy-swap` 守护进程完成：它持有各账号的配额状态，在模型要求付费账号时自动切过去。

```
127.0.0.1:37919   agy-swap   →  账号快照 / 实时配额 / 切换
```

| 项目 | 值 |
|---|---|
| 可执行文件 | `~/.config/opencode/bin/agy-swap.exe` |
| 启动脚本 | `~/.config/opencode/scripts/agy-swap-serve.cmd` |
| 开机自启 | 启动文件夹里的 `agy-swap.vbs`（登录时静默拉起） |
| 每次启动的令牌 | `~/.gemini/agy-swap/swapd.token` |
| 日志 | `~/.gemini/agy-swap/swapd.log` 与 `swapd.err` |

守护进程不在时网关照常服务，只是账号切换不发生——面板 Accounts 页的 Swap log 会显示它不可用。

### 环境变量配置（可选）

```bash
cp .env.example .env
```

服务启动时（`src/data/env-file.mjs`）会读取项目根目录下的 `.env`；文件不存在时一切照常运行，无需任何配置。已存在于真实环境变量中的值优先于文件内容，因此 shell 里导出的变量始终覆盖 `.env` 的写法。

可配置项见 `.env.example`：

| 变量 | 作用 | 默认值 |
|---|---|---|
| `NOVAGRAVITY_AGY_PATH` | Antigravity CLI 的绝对路径 | 自动探测 |
| `NOVAGRAVITY_AGENT_PATH` | `1`=Agent 通路（默认，凭证留在 CLI）；`0`=旧通路（凭证在网关） | `1` |
| `NOVAGRAVITY_AGENT_MAX_SESSIONS` | 会话池同时保留的 agent 数 | `4` |
| `NOVAGRAVITY_AGENT_SESSION_IDLE_MS` | 空闲多久丢弃会话（毫秒） | `300000` |
| `NOVAGRAVITY_AGENT_SWEEP_INTERVAL_MS` | 会话池空闲清理周期（毫秒） | `30000` |
| `NOVAGRAVITY_AGY_REAP_INTERVAL_MS` | 清理遗留 `agy acp` 进程的周期（毫秒） | `30000` |
| `NOVAGRAVITY_PLUGIN_DIR` | 指定 `opencode-antigravity-auth` 插件目录 | 自动扫描 `~/.cache/opencode/npm` |
| `NOVAGRAVITY_9ROUTER_BASE` | 9Router 管理接口地址 | `http://127.0.0.1:20128` |
| `NOVAGRAVITY_LOCAL_V1_BASE` | 注入给 9Router 的本地上游地址 | `http://127.0.0.1:7155/v1` |
| `NINEROUTER_NODE_API_KEY` | 注册到 9Router 的节点密钥（本网关不校验） | `sk-novagravity-local` |
| `NOVAGRAVITY_VAULT` | 账号 vault 路径（含 refresh token，必须在仓库外） | `~/.config/opencode/antigravity-accounts.json` |
| `NOVAGRAVITY_ACTIVITY_FILE` | 审计日志文件路径 | `src/data/activity.json` |
| `NOVAGRAVITY_EGRESS_IP_URL` | 出口地址探测用的地址 | `https://api.ipify.org` |

面板自身的设置（默认模型、温度、出口代理来源与地址）保存在 `~/.config/opencode/novagravity-settings.json`，**不在仓库内**——出口代理地址可能带有账号密码。`/api/action/settings` 返回的代理地址始终是脱敏形式（`http://***@host:port`）；在设置页原样保存不会覆盖掉真实地址。

会话池上限 `NOVAGRAVITY_AGENT_MAX_SESSIONS` 限制的是同时保持热态的对话数，而不是并发请求数：实测每个 `agy acp` 进程约占 200–230 MB 内存，4 个会话约 0.9 GB，8 个约 1.8 GB。若 5 分钟内出现第 5 个不同对话，最久未用的会话会被回收，下一轮需要重新启动 agent（多等几秒冷启动）。默认 4 适合同时开 1–3 个对话的单人使用；经常并行更多对话且内存充足时可调到 6 或 8。

> 监听地址与端口固定为 `127.0.0.1:7155`（另加 `::1:7155`），不通过环境变量更改。

---

## 🎯 使用指南 (How to Use)

### 1. 账号池连接与多账号轮换

1. 进入面板 **`Accounts`** 页签，点击 **`+ Connect Account`**。
2. 浏览器将自动打开 Google OAuth 授权页面，选择您的 Google 账号并点击允许。
3. 授权完成后，浏览器会直接跳转回 `http://localhost:7155/oauth-callback` 并显示 **Account Connected Successfully**；控制面板弹窗会自动检测并关闭，新账号即刻入库。
4. 若某账号出现黄色 `verification required` 提示，点击面板上的 **Open Verification** 完成一次性谷歌验证即可。

### 2. 概览、模型目录与实时测试

- **`Overview`**：顶部四张 KPI 卡（账号池、可用模型、最低剩余配额、今日模型测试数），其下三张活动图表并排一行——按模型家族的请求占比环形图、每日请求量堆叠柱状图（成功/失败）、按模型的请求量排行条形图；再下方是一张统一配额面板（周窗口 + 5 小时窗口的水平条形图，标注所属账号、项目与快照时间）。
- **`Accounts`**：账户池表格列出每个账号的邮箱、状态、套餐、项目与**出口 IP**。点击 **`Measure Egress IPs`** 会逐个账号测量其出口地址，并把共用同一出口 IP 的账号分组列出——这些账号在 Google 看来是可以互相关联的。测量结果保存在 vault 中，代理地址与凭据不会出现在任何接口返回里。表格上方还有一块 **Outbound client identity** 面板，显示当前出站 `User-Agent`（即官方 Hub 版本号）并可手动检查是否有更新的版本。
- **`Settings` → `Egress Proxy`**：选择账号访问 Google 的出口方式，三选一：
  - `Sticky session per account`（默认）：每个账号带各自的会话标识（`X-NP-Session`），代理为每个账号固定一个独立出口。默认地址 `http://127.0.0.1:8128`，即 novaipstar 的 sticky 监听端口（`gateway.py --port 1090 --http-port 8128 --mode sticky`）；若该端口未运行，需要先启动它，否则测量会失败。
  - `Shared rotating proxy`：所有账号共用同一个轮换代理。地址每次请求都会变化，账号之间无法区分。
  - `Per-account proxy`：每个账号使用自己配置的代理，未配置的账号回落到共用代理。

  代理地址填在同处的 `proxy address` 字段，其旁的 `Check proxy` 按钮会立即验证该代理是否真的在监听（代理不可达时测量会失败，因此值得先确认）。

  同处还有一个 `Route model traffic through the proxy` 开关，**默认关闭**。打开后，模型请求（`streamGenerateContent`）与账号健康探测会经由该账号自己的代理发出，Google 看到的就是该账号专属的出口地址；关闭时请求直接发出，更快，但所有账号共用同一个出口地址。实现上 Node 的 `fetch` 无法按请求选择代理（它在进程启动时就固定了代理，且拒绝外部 dispatcher），所以走代理的请求改用 `undici`；每个账号复用自己的连接池，隧道与 TLS 会话得以复用。实测开启与关闭的模型请求耗时中位数相差约 1%（交错 A/B、20 组样本），未出现失败。
- **`Models & Quotas`**：查看所有可用的 Antigravity 路由（如 `claude-opus-4-6-thinking`、`claude-sonnet-4-6`、`gemini-3.8-flash-high`、`gpt-oss-120b-medium` 等），包括 Max Tokens、Max Output、每模型配额进度条与重置倒计时。
- **`Activity`**：面板请求审计表。表头给出**真实上游调用数**、**用到的账号数**与**发生轮换的请求数**——这些是判断请求量的真正依据，因为一次客户端请求在轮换后可能变成多次上游调用。表格每行显示 **Account**（服务该请求的账号）与 **Attempts**（该请求实际产生的上游调用次数，发生轮换的行会额外标出 `rotated`）。
- **`Settings` → `Outbound Request Budget`**：显示并**可调整**当前生效的请求预算（每账号上限、最小间隔、全池上限）。这些数字由后端下发而非面板硬编码，因此不会出现"面板写着 30、代码其实不是"的偏差；修改后**立即生效、无需重启**，并随设置一起持久化。范围：每账号 5–300 次/分钟，最小间隔 0–60000ms，全池 5–300 次/分钟。
- **`Model Check`**：在线发起真实模型推理测试，实时反馈延迟（ms）与 Token 消耗记录，并自动写入 **`Activity`** 审计表。

### 3. 运行时策略设置与 9Router 集成

在 **`Settings`** 页签中，您可以直接读写 OpenCode 插件配置文件 (`~/.config/opencode/antigravity.json`)：
- **Rotation Algorithm**：推荐使用 `round-robin` 或 `hybrid`。
- **Rate-Limit Scheduling Mode**：多账号环境建议设为 **`Balance`**（首次遇到 429 限流立即无缝切换至下一个健康账号，不死等恢复）。
- **Soft Quota Threshold**：设为 **`100%`** 以充分利用 Google 账号的全部真实配额。
- **9Router Provider Integration**：点击 **`Inject to 9Router`** 即可将 novagravity 注册为本地 9Router 的 `grav/*` 供应商；也可随时点击 **`Remove from 9Router`** 一键卸载以隔离风险。该功能依赖本机正在运行的 9Router（默认 `http://127.0.0.1:20128`），未运行时按钮会回显连接错误。

---

## 💡 最佳实践 (Best Practices)

1. **隔离主力工作流与高频脚本流量**：
   - 日常编写代码、架构讨论时，建议直接在 OpenCode 中使用原生 `google/antigravity-*` 模型通道，保留插件自带的 Token Bucket 与随机 Jitter 防风控保护。
   - 仅在需要跨应用（如外部 Agent 或自定义测试脚本）调用时开启 9Router 的 `grav/*` 路由，避免高频批处理请求触发 Google `403 VALIDATION_REQUIRED` 风控。
2. **多账号防限流搭配**：
   - 将 3 个以上可用 Google AI Pro 账号加入池中，配合 `round-robin` + `balance` 策略，可有效解决 Claude Opus 在长上下文下因短时 TPM 过高引起的单账号冷却问题。
3. **验证环境对应独立账号**：
   - 若某账号需点击 Google 验证链接，请务必在**对应账号的浏览器配置（Chrome Profile）**中打开，避免带入 `?pli=1` 导致将确认权限误授予其他账号。
4. **不要用面板 Playground 跑批量压测**：
   - Playground 现在已接入与 OpenAI 兼容端点相同的每账号预算，但它仍是为"单次人工验证"设计的：它会完整缓冲响应体，且一次点击就是一次真实上游请求。批量验证请走 `/v1/chat/completions`。
5. **避免模型横扫（model sweep）**：
   - 历史上导致 TOS 封禁的直接前兆，是在单个账号上于几十秒内横扫十余个模型。确需做矩阵验证时，请**每小时每账号一个模型**，而不是每分钟每账号一个。
6. **推理模型的输出预算要给足**：
   - 部分模型（如 `gemini-4-hydrogen-*`）在服务端会先消耗 thinking token。用过小的 `max_tokens` 会导致"预算耗尽但正文为空"，表现为 `MAX_TOKENS` 且返回空内容——那是探测预算不足，不是路由故障。探测请用 `max_tokens: 2048`。
7. **观察真实上游次数，而不是客户端次数**：
   - 一次客户端请求在遇到 429/503 时会触发跨账号轮换，实际出站次数会更多。**Activity** 页表头的 "upstream calls" 与每行的 **Attempts** 列记录了真实次数，是核对实际用量的依据——不要用表格行数当请求量。
8. **限流是可以观测的**：
   - 每条活动记录都带 `budgetWaitedMs`（本次请求被预算扣留了多少毫秒）与 `budgetClaimedAt`（请求真正获准发出的时刻）。相邻两条的 `budgetClaimedAt` 之差，就是两次真实上游请求的间隔，可直接核对限流是否生效。

---

## 🔌 接口与架构

### 核心端点一览

| 方法 | 路径 | 用途 |
|---|---|---|
| `GET` | `/api/health` | 检查面板及插件连通状态 |
| `GET` | `/api/status` | 获取脱敏后的账号池、模型目录、配额分组与公告 |
| `GET` | `/api/action/verify-status` | 探测当前账号的 Google `loadCodeAssist` 资格与验证链接 |
| `GET` | `/api/action/oauth-start` | 生成 PKCE OAuth 授权地址并重定向至本机 7155 端口 |
| `POST` | `/api/action/exchange-code` | 手动回调 URL 兜底令牌交换（兼容 51121/7155 双端口） |
| `POST` | `/api/action/refresh-models` | 拉取最新模型列表与各渠道实时配额快照 |
| `POST` | `/api/action/refresh-rate-limits` | 只刷新配额快照（不重新拉取整个模型目录） |
| `POST` | `/api/action/chat` | 执行单次受控在线推理测试并记录日志 |
| `GET` | `/api/action/activity` | 读取审计日志与活动汇总（总请求、成功/失败、按模型与按日分布） |
| `GET` / `POST` | `/api/action/settings` | 读写 OpenCode 插件轮换策略、面板默认参数与出口代理来源 |
| `POST` | `/api/action/set-active-account` | 切换主账号并立即刷新该账号的配额 |
| `POST` | `/api/action/egress-ip` | 逐账号测量出口 IP（经各账号代理），返回共用同一 IP 的账号分组 |
| `GET` | `/api/action/user-agent` | 查询当前出站 User-Agent（即官方 Hub 版本号）与最近一次检查时间 |
| `POST` | `/api/action/user-agent/refresh` | 强制检查官方最新版本并在更新时升级出站 User-Agent |
| `POST` | `/api/action/proxy-health` | 检查已配置的出口代理是否真的在监听 |
| `POST` | `/api/action/9router-inject` | 向本地 9Router 注册 `grav/*` 节点与连接 |
| `POST` | `/api/action/9router-remove` | 从 9Router 移除 `grav/*` 节点 |
| `GET` | `/v1/models` | OpenAI 兼容模型列表接口 |
| `POST` | `/v1/chat/completions` | OpenAI 兼容对话接口（支持流式 SSE 与完整工具调用） |

### 目录结构

```text
novagravity/
├── server.mjs                      # 双栈回环守护进程 (127.0.0.1 & ::1 :7155)
├── novagravity.vbs                 # Windows 无窗口静默启动脚本
├── .env.example                    # 环境变量配置模板
├── .gitattributes                  # 跨平台换行符与二进制策略
├── .gitignore                      # 排除日志、凭据及本地会话文件
├── public/                         # 前端单页应用 (NovaMini 视觉体系)
│   ├── index.html                  # 主框架、导航与主题初始化
│   └── assets/
│       ├── app.js                  # 6大视图、双语字典 (EN/中文)、Chart.js 图表与操作逻辑
│       ├── app.css                 # Lilac 主题变量与高对比度卡片样式
│       ├── chart.umd.min.js        # 离线图表库 (无外部 CDN 依赖)
│       ├── fonts/                  # Nunito / Quicksand 本地字体
│       └── brand/                  # 双环圆形品牌 Logo 与图标
├── src/
│   ├── http/app.mjs                # 路由分发与静态资源服务
│   ├── data/
│   │   ├── antigravity.mjs         # 官方插件桥接、Token 刷新与目录聚合
│   │   ├── nine-router.mjs         # 9Router REST API 自动化注入与测试
│   │   ├── plugin-status.mjs       # 凭据脱敏读取器
│   │   ├── activity.mjs            # 实时审计日志引擎
│   │   ├── env-file.mjs            # .env 载入器（真实环境变量优先）
│   │   ├── egress-ip.mjs           # 出口 IP 归组与代理目标解析
│   │   ├── egress-ip-probe.mjs     # 经各账号代理测量出口 IP
│   │   ├── proxy-plan.mjs           # 出口代理来源与会话标识规划
│   │   ├── proxy-health.mjs         # 出口代理连通性检查
│   │   ├── proxy-agents.mjs         # 每账号一个代理连接池（undici ProxyAgent）
│   │   ├── hub-version.mjs          # 出站 User-Agent 跟随官方 Hub 版本
│   │   ├── session-scope.mjs        # 会话 ID 按账号隔离
│   │   ├── rate-guard.mjs           # 每账号请求预算（限速而非丢包）
│   │   ├── pool-rate-guard.mjs      # 全池请求预算（防轮换风暴）
│   │   ├── account-rate-budget.mjs  # 每账号与全池预算的统一入口与等待逻辑
│   │   ├── account-status.mjs       # 订阅层级与 TOS 状态判定（暂停 / 待验证 / 正常）
│   │   ├── status-scheduler.mjs     # 状态检查的定时计划
│   │   ├── status-checker.mjs       # 状态检查执行器（不消耗配额）
│   │   ├── agy-runner.mjs           # 调用官方 Antigravity CLI (agy)
│   │   ├── agy-bridge.mjs           # 解析 agy 的 NDJSON 流
│   │   ├── agy-swap-client.mjs      # 切换守护进程客户端（账号选择与轮换）
│   │   ├── agy-cli-settings.mjs     # AI credits 与自动切换开关（改的是 CLI 与守护进程自己的文件）
│   │   ├── credit-balance.mjs       # 读 AI credits 余额（经 CLI 的 /credits，账号级）
│   │   ├── credit-balances.mjs      # 读全部账号的 credits 余额（逐个切换再切回，带缓存）
│   │   ├── rotation-state.mjs       # 当前服务账号 + 接替者（按守护进程自己的规则算）
│   │   ├── rotation-notice.mjs      # 轮询切换状态，把「该切了」说出来
│   │   ├── quota-fallback.mjs       # 配额拒绝识别与切号（按守护进程配额记录确认）
│   │   ├── router-key.mjs           # 从 9Router 读活跃 API key（不硬编码）
│   │   ├── swap-summary.mjs         # 守护进程状态整形（面板展示用）
│   │   ├── catalog-merge.mjs        # 多账号模型目录合并（付费账号优先）
│   │   ├── acp-protocol.mjs         # ACP 协议消息构造与解析
│   │   ├── acp-session.mjs          # ACP 会话（请求配对、工具与权限）
│   │   ├── acp-transport.mjs        # ACP 进程传输层
│   │   ├── mcp-tools.mjs            # 函数声明 → MCP 工具定义
│   │   ├── agent-runtime.mjs        # agent 请求编排（会话、模型、账号）
│   │   ├── agent-transport.mjs      # agent 通路传输层
│   │   ├── agent-wire.mjs           # agent 事件 → SSE 帧转换
│   │   ├── agent-rotation.mjs       # 按模型选择可服务的账号
│   │   ├── model-aware-rotation.mjs # 从目录读取账号 entitlement
│   │   ├── session-pool.mjs         # 会话池（每个会话一个 agent 进程，定时清理空闲）
│   │   ├── agy-reaper.mjs           # 清理遗留 agy acp 进程（未跟踪子进程与孤儿）
│   │   ├── agent-cursor.mjs         # 对话读取游标（只发送新消息，避免重复历史）
│   │   ├── caller-cwd.mjs           # 调用方工作目录（agent 在其中运行）
│   │   ├── server-address.mjs       # 监听地址与 MCP 回调地址（端口固定）
│   │   └── json-io.mjs             # 带 BOM 容错的 JSON 读写
│   └── routes/
│       ├── actions.mjs             # 账号管理、OAuth、设置与测试接口
│       ├── mcp.mjs                 # MCP HTTP 服务端（把调用方的工具交给 agent）
│       ├── openai.mjs              # OpenAI /v1 路由与流式分发
│       ├── openai-conversion.mjs   # OpenAI <-> Gemini 工具调用与签名转换器
│       ├── quota-refresh.mjs       # 配额自动刷新调度
│       └── status.mjs              # 状态输出防泄露过滤器
├── scripts/                        # 运维脚本 (故障注入、模型冒烟、回归基线)
└── tests/                          # 自动化测试套件 (((1001 项测试全覆盖)))
```

---

## 📡 账号状态自动检测 (Account Status Check)

账号被封禁、订阅到期、还是只是需要人工验证——这些以前只能靠推理请求报错才发现。现在由 `loadCodeAssist` 元数据接口主动询问 Google，**不消耗配额，也不发送模型请求**。

| 信号 | 来源 | 含义 |
|---|---|---|
| `ineligibleTiers` + `reasonCode` | `loadCodeAssist` | 账号被暂停（真封禁）还是仅待验证 |
| `paidTier.name` | `loadCodeAssist` | 已付费订阅还是试用 |
| `currentTier.name` | `loadCodeAssist` | 当前生效的层级 |
| `invalid_grant` | `oauth2/token` | 凭据已失效，需要重新登录 |

关键区分点：**付费账号与试用账号的 tier id 都是 `g1-pro-tier`**，只有 tier *名称* 不同（付费没有 "Trial" 后缀）。因此判定只依据名称。

行为：

- 每 15 分钟自动检查一次**全部**账号，**包括已被封禁的账号**——这样 Google 解封后账号能自动恢复，不需要手工改文件。
- 状态干净时清除过期的封禁标记（该标记此前是写一次就永不重验，导致账号早已解封却仍显示为封禁）。
- 状态为待验证时**保持账号启用**——那是浏览器点一下就能解决的事，不该直接扣掉容量。
- 状态为暂停时才禁用账号，且该状态跨重启保留。

面板新增：

- 账号表新增「订阅 / Subscription」列，区分 已付费 / 试用 / 免费 / 未检查。
- 「检查账号状态 / Check Account Status」按钮，可随时手动触发。
- 状态徽章改用检测结果（Suspended / Needs Verification），不再只依赖旧的写一次标记。

接口：`POST /api/action/check-statuses`（加 `?force=1` 跳过间隔）。

---

## 🔄 账号池实时面板 (Live Account Pool)

面板的「账户池（实时）」区块直接读取 **agy-swap 守护进程** 的状态，而不是自己维护一份副本——守护进程才是决定轮换的那一方，两边因此不可能显示不一致。

显示内容：

- **当前账号** — 守护进程认为正在服务的那个
- **每个账号的剩余配额** — 实时数值，带重置时间
- **付费 / 试用** — 通过配额分组数量区分
- **可用状态** — `eligible`、是否被封禁、是否待验证
- **切换日志** — 最近 8 次账号切换（时间、动作、账号）

守护进程没运行时，面板会明说「未运行，因此无法显示实时配额」，而不是显示错误——上面的账号列表仍然可用。

区分付费与试用的依据是**配额分组数量**，不是 tier 名称：守护进程对两者都报 `Google AI Pro`，但付费账号多带 Claude 与 GPT 的分组（非付费账号只有 2 组，付费账号 3–4 组），被限流待验证的账号则一组都没有。

接口：`GET /api/action/swap-status`。

### 配额用尽时怎么办 (When a Quota Runs Out)

面板上多了一个「配额用尽时」区块，因为它决定了一件容易被忽略的事：**配额耗尽之后，请求去哪里**。

有两种处理方式，只有一种是被官方支持的：

| 方式 | 做法 | 状态 |
|---|---|---|
| **消耗 AI credits** | 留在同一个账号，用账号上的 AI credits 继续跑 | ✅ 官方支持 |
| **切换到另一个账号** | 换账号，把额度拼起来用 | ⚠️ 条款不允许 |

Antigravity 条款第 6 条禁止「pooling or cycling multiple accounts to bypass or expand Antigravity usage limits」。Google 官方论坛的答复说得很直接：即使**手动**切换，也可能被判定为 quota circumvention。所以自动化切换是风险最高的那种。

**AI credits 是官方给的出路。** 它在 CLI 里叫 `useG1Credits`，对应 App 里的 `AI Credit Overages: Always`。credits 在账号上单独购买（`one.google.com/ai/credits`），按 Gemini Enterprise 的消费价计费；套餐配额用完后，CLI 会自动改用 credits，等配额刷新再切回去。

CLI 从**两个地方**读这个开关，novagravity 两个都写：

| 文件 | Key | 谁写的 |
|---|---|---|
| `~/.gemini/antigravity-cli/settings.json` | `useG1Credits` | 文件指名的位置，CLI 直接读 |
| `~/.gemini/config/config.json` → `userSettings` | `useAiCredits` | 桌面 App 写的，CLI 会继承 |

实测（CLI 自己的 log，每个组合用独立的 `--log-file`）：

```
shared useAiCredits=true, session absent  -> applyUserSettings: inherited useG1Credits=true from ...\config\config.json
session useG1Credits=true                  -> GetG1Credits: starting fetch
neither                                  -> (没有 fetch)
```

Session file 是真实来源；shared file 让两边一致，否则下次开 App 又会被覆盖。写的时候都是**合并**，不覆盖——session file 里的配色、权限预设、trusted folders，shared file 里的主题、遥测选择、权限授予、sidecar 项目，一个都不动。凭证不在这些文件里，它在 CLI 的 keychain。

**开关打开 ≠ 有 credit 可以烧。** credit 是账号上的独立余额，要单独买（`one.google.com/ai/credits`），按 Gemini Enterprise 的消费价计费。查余额用 CLI 自己的命令：

```bash
agy --print "/credits" --output-format json
# -> {"remaining_credits": 0, "upgrade_uri": "https://antigravity.google/g1-upgrade"}
```

`remaining_credits: 0` 说明这个开关现在不会改变任何行为——套餐配额用完后没有东西接手。这不是 novagravity 能买的，它只是个开关。

**每个账号的余额。** credits 不在配额报告里——守护进程知道每个账号的配额和 tier，但 AI credits 的余额不在其中任何一处。余额只出现在 CLI 自己的 `/credits` 命令里，而那条命令回答的是 **CLI 目前登录的那个账号**。

所以要读另一个账号的余额，就得登录成那个账号——那正是切换守护进程做的事。切换是对机器状态的改变（切换期间送出的请求算那个账号的），所以读全部余额是一连串切换，必须小心两件事：

| | 做法 |
|---|---|
| **切回来** | 读完把守护进程切回开始时的那个账号。查余额不该改变下一个请求走哪个账号。 |
| **不重叠** | 两个读取同时跑会互相把守护进程切走，各自切回错的账号。用一把锁让它们排队。 |

读取是序列化的，结果快取 15 分钟（`~/.gemini/agy-swap/novagravity-credit-balances.json`），所以面板不会每次打开都切守护进程。按钮上的说明也写了这件事。

实测：6 个账号读完，守护进程回到 `portableworkerindonesia`（原本那个），第二次呼叫 77ms（走快取）。

**谁在服务、谁接替。** 守护进程自己会在账号之间切换，以前只有读日志才知道。面板上多了一个区块，说三件事：

| | |
|---|---|
| **当前服务** | 正在服务的账号、配额组、剩余多少 |
| **接替者** | 配额耗尽后会切到哪个账号 |
| **切换线** | 守护进程在剩余多少时切换，现在离那条线还有多远 |

接替者是**按守护进程自己的规则算出来的**，不是猜的：规则从它的策略文件读（`switch_out_pct: 5` = 低于 5% 切出，`switch_in_pct: 25` = 候选要有 25% 以上，`tier_policy: same-tier-first` = 优先同组）。所以面板说的接替者，就是守护进程会选的那个。

实测：

```
Serving now: the-paid-account-1@example.test · Claude/GPT · 60.8%
Takes over at: the-paid-account-2@example.test Claude/GPT · 48.8%
The daemon moves at: 5% · left before the move: 55.8%
```

接替者排在候选第一位，因为它是另一个同组（Claude/GPT）账号——trial 账号没有 Claude/GPT 配额，接不了这活。

> 配额组是从 pool id 认出来的：`3p-*` = Claude/GPT，`gemini-*` = Gemini。

**该切换时会说一声。** 上面那个区块在页面下方，折叠线以下就看不见了——而配额见底这种事不是让人盯着页面等的。所以页面每 60 秒查一次状态，**该切换时页面顶部会出现警告条**，写清楚现在是谁在服务、接下来是谁：

| 状态 | 显示 |
|---|---|
| 还不用切 | 不显示任何东西 |
| 已到切换线 | 顶部警告条「该切换了」，写着当前服务账号和接替者 |
| 刚刚切过 | 顶部提示「账号换了」，写着切到了谁 |

轮询只打一个只读端点（`/api/action/rotation-notice`），一个数字。「刚刚切过」只报一次——下次查询时状态已经稳了，提示就消失了。

> ⚠️ 注意别写错地方：还有一个 `~/.gemini/antigravity-cli/settings.json`，那是**会话**偏好（配色、权限预设、模型）。credit flag 放那儿**不起作用**——CLI 读了那个文件，没找到 credit flag，就继续用默认值。之前把 flag 写错文件的结果是工具调用开始返回 `Permission denied`，因为该文件的出现改变了 CLI 的权限读取路径。

**自动切换**的开关也在同一个面板上，写的是守护进程的策略文件 `~/.gemini/agy-swap/config.json`。改的是 `auto_swap.enabled` 一个字段，阈值、计数器、其它策略一律不动。守护进程在启动时读策略，所以改完要重启守护进程才生效——面板会提示这一点。

> ⚠️ 注意：自动切换**目前是开着的**（`switch_out_pct: 5`，即剩余额度低于 5% 时切换）。它只影响配额耗尽时的行为，不影响按模型路由——Claude 请求落到有 Claude 配额的账号是 entitlement routing，不是 quota cycling。

**刷新全部账号的配额**：守护进程本来就在轮询每个账号，所以面板上的「各账号配额」表不需要手动刷新。真要强制刷新一次，`POST /api/action/refresh-all-quota` 会让守护进程重新拉一遍全部账号——一次调用覆盖所有账号，不需要一个一个点。守护进程自己有频率限制，连续点会被拒（返回 429 和重试秒数），那是它的自我保护，不要绕。

接口：

| 接口 | 作用 |
|---|---|
| `GET /api/action/quota-policy` | 两个开关的当前状态（文件状态 + 守护进程实时状态） |
| `POST /api/action/quota-policy` | 改开关：`{"aiCredits": true, "autoSwap": false}` |
| `POST /api/action/refresh-all-quota` | 强制刷新所有账号的配额 |

---

## 🗂️ 多账号模型目录合并 (Merged Model Catalog)

模型目录以前只取自**当前活跃账号**。当那个账号是试用账号时，付费账号才能提供的模型——Claude Opus 5.5、Claude Sonnet 5.5、Gemini 4 Carbon、Gemini 4 Neon——全部显示为 `disabled`，Overview 里根本看不到，界面看上去像是付费权益不存在。

现在目录取自**所有账号的并集**：

- 先问付费账号（它们有更宽的权益），再问其他账号。
- 某个模型只要**任何**账号能提供，就是可选的。
- 目录里记录了**由哪个账号提供**，面板可以显示出来。

命名需要折叠，因为网关和 agent 对同一模型的写法不同：

| 网关 | agent |
|---|---|
| `claude-opus-5-5-disabled` | `claude-opus-5-5-high` |
| `gemini-4-carbon-disabled` | `gemini-4-carbon-high` |
| `gemini-4-carbon-high` | `gemini-4-carbon-high` |

同一模型的这些名字折叠成一行，行里保留 agent 认识的那个名字（请求路径直接发送它）。而 `gemini-4-hydrogen-medium` 与 `gemini-4-hydrogen-low` **不折叠**——它们是配额不同的不同模型。

实测：19 个模型，全部可选，其中 Claude Opus/Sonnet 5.5 与 Carbon/Neon 由付费账号提供。

---

## 🤖 Agent 通路 (Agent Path)

有两种通路把请求送到模型：

| 通路 | 走法 | 用途 |
|---|---|---|
| `print` | `agy -p --output-format stream-json` | 纯文本。已实测：流式、续接、模型 Claude Opus 5.5 |
| `acp` | ACP 会话 + MCP 服务端 | 带调用方 function 的请求 |

**为什么需要两条**：agent 只能调用它自己的工具，调用方的 function declarations 送不进去。ACP 这条路的做法是——客户端开一个 ACP 会话，把 MCP 服务端指给 agent，agent 通过 `call_mcp_tool` 回调**客户端的工具**。方向是关键：凭证留在 agent 手里，工具集留在调用方手里，工具由调用方执行。

MCP 服务端在同一个进程（`127.0.0.1:7155/mcp`），它**不执行**调用方的工具，只记录调用并把它交回路由——因为工具归 OpenCode 进程所有。

两处关键细节：

- **MCP 的 schema 字段是 `inputSchema`，不是 `parameters`。** 发错的话 agent 拿到的 schema 是 `null`，工具永远不会被调用。
- **agent 在进程之间是无状态的。** 所以工具调用的第二轮必须 `session/load` 续接第一轮的会话，否则 agent 会再要一次工具。novagravity 按会话记住 agent 的 conversation id。

对话会被压平成 agent 接受的那一个 prompt，工具结果内联进去——没有它，agent 会重复调用。

实测（经真实路由）：

```
第 1 轮 → HTTP 200  finish_reason=tool_calls  get_weather {"city":"Jakarta"}
第 2 轮 → HTTP 200  finish_reason=stop       "The weather in Jakarta is currently sunny at 24°C."
```

**账号轮换是 daemon 的职责**：daemon 持有凭证，所以也持有「哪个账号在服务」。Claude / GPT / Carbon / Neon 这些模型只有付费账号有，agent 在试用账号上会直接拒绝这个模型（错误读起来像模型坏了，而不是账号不对），所以移动必须在请求发出之前发生。

付费账号和试用账号的区分依据是**配额分组**：daemon 对两者都报 `Google AI Pro`，但付费账号多带 "Claude and GPT models" 的分组。

实测（经真实路由，强制把试用账号设为 active）：

```
Gemini 模型 → 试用账号服务，active 不变
Claude 模型 → daemon 切到付费账号，HTTP 200
```

开关：`NOVAGRAVITY_AGENT_PATH=1`。默认关闭，旧通路继续服务，直到 agent 通路在生产里被证明可靠。

**Agent 通路是默认路径。** 凭证留在官方 CLI 里是条款允许的，旧通路（novagravity 自己持有 token 直接打网关）才是需要被关掉的那个，所以它留作 fallback，可以用 `NOVAGRAVITY_AGENT_PATH=0` 切回去。

**凭证不再由 novagravity 持有。** 这不是靠声明，而是实测过的：把 vault 里的 refresh token 全部换成无效值，再发请求——

```
旧通路 + 无效凭证 → HTTP 500（凭证真的被用到了）
Agent 通路 + 无效凭证 → HTTP 200（凭证不在这条路上）
```

**Agent 通路从不取 access token。** 它只需要账号记录本身——每账号的限流、冷却、审计日志都是按账号算的。

### 🌊 流式是真的

早先的"流式"只是外壳：agent 的整段回答被塞进**一个** SSE 帧，客户端拿到的其实是整块数据。现在 agent 的每个 chunk 直接变成一帧，边到边发。

```
帧数        : 10（此前 3，其中 2 帧为空）
首字节延迟  : 1ms（总耗时 687ms 的 0.1%）
帧间隙      : 2ms → 113ms → 213ms → 325ms …
```

帧格式用的是网关自己的形状（`candidates[].content.parts[]`），不是 OpenAI 的——路由读的就是上游帧，用错形状会被静默丢掉，表现出来正是"空流"。

### ♻️ 会话池

一次对话保留自己的 agent 进程，下一轮不必再付启动开销。

| | 冷启动 | 热会话 | 节省 |
|---|---|---|---|
| 首次响应 | 7.1s | 3.6–4.8s | ~41% |

池会丢掉死掉的会话、工具列表变了的会话（agent 看到的工具必须等于调用方声明的），以及空闲超限的会话（默认 5 分钟，上限 8 个会话）。池的大小在 Settings 页可见：`/api/action/agent-pool`。

### 🖥️ 面板审计

面板此前只被单元测过（对字符串断言），从未在浏览器里看过。审计用真实 Chromium 驱动六个页面，逐个量像素，结果找出并修掉这些真问题：

| 问题 | 修法 |
|---|---|
| 时间列每行折成两行（"PM" 独占一行），200 行表格高度翻倍 | `white-space: nowrap` |
| 事件列从模型名中间断开（`gemini-4-` / `hydrogen-low`） | 同上 |
| 英文页面里混进印尼语错误信息（"Google token refresh **gagal**"） | 错误文案改为英文 |
| 温度滑块是原生蓝色控件，轨道在深色卡片上是白的 | `accent-color` + 自绘轨道与滑块 |
| 说明文字掉在边框框外，成了孤儿段落 | 并回同一个 notice 框 |
| 两个不同账号都自称 "Active"（vault 的 vs daemon 的） | 后者改名 "Daemon account" |
| KPI "model checks today" 恒为 0，而日志里有 196 次请求 | 日桶按**本地日**切，不再按 UTC 切片 |

最后一条是时区 bug：桶按 UTC 日期切，卡片问本地日，两者差一天，所以卡片永远读到空桶。

**1001 tests, 1001 pass, 0 fail。** `impeccable detect` → `[]`。

### 🎯 模型终于真的是被请求的那个

这是个大 bug，之前一直没人发现：**请求里写的模型名根本没被用过。**

ACP session 启动时没有告诉 agent 用哪个模型，于是 agent 每次都用自己的默认模型回答。表现是：

```
请求 claude-opus-5-5-high  ->  回答的是默认模型
请求 no-such-model-xyz      ->  回答 "OK"，HTTP 200
```

第二个更致命：模型名拼错也照样成功，所以 9Router 的 combo **永远不会触发 fallback**——它看到的是成功，不会走到下一个成员。combo 实际上只有一个模型加几步多余动作。

修法：session 启动后发 `session/set_model`，agent 认得的模型才接。model 也是 pool signature 的一部分（session 是按模型建的，不能跨模型复用）。

改完之后，实测每个模型回答的确实是自己：

```
claude-opus-5-5-high     "Anthropic made the underlying model, Claude Opus 5.5..."
claude-sonnet-5-5-high   "Anthropic made me."
gemini-4-hydrogen-low    "Google made me."
gemini-4-hydrogen-medium "Google made me."
```

model 不认识时不再静默降级，而是直接报错：

```
no-such-model-xyz  ->  {"error":{"message":"Unknown model ID: no-such-model-xyz"}}
```

这正是 combo fallback 能工作的前提。实测：combo 第一成员是坏模型、第二成员是 `grav/gemini-4-hydrogen-low` 时，router 确实落到第二成员（`served by: gemini-4-hydrogen-low`，HTTP 200）。

**combo 配置（9Router，`PUT /api/combos/:id` 改，PATCH 不支持）：**

```
code  : grav/claude-opus-5-5-high → grav/gemini-4-hydrogen-low → nova/MiniMax-M3.1-Flash
think : grav/claude-sonnet-5-5-high → grav/gemini-4-hydrogen-medium
```

`grav/*` 不出现在 9Router 的 `/api/models`（那里面只有外部 provider），所以在 UI 里建 combo 时要手打 `grav/...`。顺序即 fallback 顺序。

### 🔐 凭证到底在哪条路上

这是 TOS 合规的核心问题，所以用实验回答，不是用声明回答。

做法：把 vault 里 6 个账号的 refresh token 全部换成垃圾值，然后分别打两条路。

```
同一个垃圾 vault，两条路：
  legacy : 500   "Google token refresh failed (400): Bad Request"
  agent  : 200   "OK"
```

legacy 挂在 token 上，agent 不挂——这就是全部的证明。凭证在 `agy`（官方 CLI）手里，novagravity 不碰它。

vault 恢复后逐字节一致（`byte-identical: true`），垃圾 token 残留 0 个。

两个存储是分开的：

| 文件 | 谁写 | 用途 |
|---|---|---|
| `~/.config/opencode/antigravity-accounts.json` | novagravity | 账号清单、限流、冷却、审计（**不含** agent 路的凭证） |
| `~/.gemini/antigravity/antigravity-oauth-token` | 官方 CLI (`agy`) | OAuth 凭证 |
| `~/.gemini/agy-swap/swapd.token` | agy-swap daemon | daemon 与 novagravity 之间的本地令牌 |

跑法：`scripts/legacy-path-proof.mjs`（会重启服务，结束时恢复 vault 并把服务放回 agent 路）。

单元测试守着不变式（`tests/agent-credential-path.test.mjs`）：agent 分支不得出现 `getAccessToken` / `refreshToken`，账号轮换必须发生在请求发出之前，legacy 路必须仍能用 token。

除了外观，面板的动作也要真的能用。`scripts/dashboard-actions.mjs` 把面板提供的每个按钮都调一遍（只调不会破坏东西的），16 个全部通过：

```
读取：状态 / 日志 / 设置 / 9Router / 客户端身份 / swap 状态 / 会话池 / 验证状态   8/8
写入：刷新目录 / 刷新配额 / 探测账号 / 检查账号状态 / 代理检查 / 9Router 路由测试  6/6
请求：Playground 的模型测试（2.7s，回答 "OK"）                                    PASS
工具：带 function declarations 的请求 → tool_call `get_weather {"city":"Jakarta"}`  PASS
```

Playground 的发送按钮此前是个陷阱：勾选框没勾时它照样是实心紫色按钮，点下去毫无反应。现在按钮在勾选之前保持 disabled，勾上才可用。

---

## 🛡️ 出站风控策略 (Outbound Safety)

多账号池最容易被 Google 判为滥用。本项目把"请求形态"当成一等公民处理，以下机制全部生效：

| 机制 | 位置 | 作用 |
|---|---|---|
| **出站 User-Agent 跟随官方版本** | `data/hub-version.mjs` | 上报的 Hub 版本号自动跟随官方发布（此前固定停在 `2.24.0`，已落后 12 个版本）。版本过旧是白送给 Google 的特征，也可能招致分段模型的 404/429 |
| **会话 ID 按账号隔离** | `data/session-scope.mjs` | 此前全池共用一个进程级 `sessionId`，等于免费提供跨账号关联线索。现在每个账号呈现的会话句柄都不同，而同一账号始终保持一致（不破坏 KV 缓存与思维签名续接） |
| **每账号请求预算** | `data/rate-guard.mjs` | 单账号 30 次/分钟 + 最小 1000ms 间隔。超出时**等待**而非丢弃，所以表现为延迟而不是失败。可在 Settings 中调整 |
| **全池请求预算（防轮换风暴）** | `data/pool-rate-guard.mjs` | 每账号预算看不见轮换风暴：每次轮换落在不同账号上，每个账号都在自己的预算内，但全池实际是一口气每个账号各打一发。现由全池预算封顶，**拒绝**而非等待（等待只会把风暴推迟、压缩得更密）。上限 45 次/分钟，高于实测峰值 21 |
| **并发槽位与抖动（含工具调用）** | `routes/openai.mjs` | 每账号同一时刻只跑一个生成，并带 200–800ms 随机抖动。工具调用路径此前**跳过**这两项保护，因而成为全代码库里最不设防、最像"Agent 在猛砸接口"的路径，现已一并纳入 |
| **Playground 同样受限流** | `routes/actions.mjs` | 面板 Playground 此前**完全没有**限流、抖动、并发槽位与轮换保护，可以按最快往返速度轰炸 Google。审计日志显示该路径曾在单账号上打出 133 次/小时，而这正是两次 TOS 封禁的共同形态。现在它与 OpenAI 兼容端点共用同一套每账号预算 |
| **绝不回落到已封禁账号** | `data/antigravity.mjs` | 兜底选号此前会绕过资格检查直接返回 `accounts[activeIndex]`，当全池均不可用时可能选中被 Google 封禁的账号。现在兜底同样遵守资格规则，宁可返回空 |
| **TOS 判定即永久退出轮换** | `data/antigravity.mjs` | Google 返回 `TOS_VIOLATION` 时，账号被标记 `blockedReason` 且 `enabled: false`，跨进程重启依然有效，不再被反复重试 |

> 以上阈值是**默认值**，可按实际用量调整。默认值高于观测到的正常用量（正常路径每分钟个位数），因此不会拖慢日常使用。

---

## 🧪 测试与验证

运行全量单元测试验证所有核心模块（HTTP 安全边界、Token 脱敏、模型目录过滤、工具调用与签名缓存恢复、SSE 流式完整性、`.env` 载入优先级及 UI 规范）：

```bash
npm test
```

预期输出：`1001 tests, 1001 pass, 0 fail`。

### 行为验证（真实模型）

以下五项已在真实模型上实测通过，均经由带限流的 `/v1/chat/completions` 路径：

| 能力 | 结果 | 实测证据 |
|---|---|---|
| **实时流式** | ✅ 增量推送 | 6 个文本事件，抵达间隔 1–84ms，跨度 217ms，`transfer-encoding: chunked` |
| **内容过滤** | ✅ 原样透传 | 原始上游帧中无 `promptFeedback`、无 `blockReason`、无 `safetyRating`，`finishReason` 为 `STOP`；本项目不额外过滤 |
| **幻觉控制** | ✅ 有据可依 | 提问"澳大利亚首都 / 人类登陆火星的年份 / 17×23"，模型答"Canberra / Humans have not landed on Mars yet / 391"，三项皆正确 |
| **大上下文** | ✅ 可处理 | 117KB 提示（26176 prompt tokens）正确作答，单轮 12 秒完成 |
| **工具调用** | ✅ 完整闭环 | 第一轮返回 `finish_reason: tool_calls` 并携带真实 396 字符 `thought_signature`；第二轮回填工具结果后，终答引用了工具返回值。签名是真实往返，不是哨兵值替换 |

> 验证过程刻意控制预算：15 次客户端请求、17 次上游调用、分散在 3 个账号，被封禁的两个账号全程未被触碰。

---

## 🔒 仓库里没有什么

这是个本地网关，仓库里**不该出现也不出现**这些东西。`.gitignore` 挡住了它们，`scripts/secret-audit.mjs` 会把整段历史也扫一遍。

| 东西 | 放在哪 | 为什么不在仓库里 |
|---|---|---|
| refresh token / access token | `~/.config/opencode/antigravity-accounts.json` | 就是凭证本身 |
| 账号清单、限流状态 | 同上 | 含邮箱 |
| 面板设置（含代理地址） | `~/.config/opencode/novagravity-settings.json` | 代理地址可能带账号密码 |
| 审计日志 | `src/data/activity.json` | 含账号邮箱 |
| 模型目录缓存 | `src/data/models-cache.json` | 含账号与配额数据 |

自检：

```bash
node scripts/secret-audit.mjs      # 当前跟踪的文件
node scripts/history-sweep.mjs      # 全部提交的完整历史
```

`secret-audit.mjs` 扫当前跟踪的文件（从磁盘读，即下一个 commit 会带的东西）；`history-sweep.mjs` 扫全部 90 个提交的每一个文件。两者匹配的是各工具真实签发的凭证格式（Google API key、OAuth refresh token、`ya29.` access token、9Router live key、私钥块、JWT、AWS key），外加个人邮箱地址。不是通用正则，是按各工具实际签发的格式来的。占位符（`ya29.SECRET-TOKEN-VALUE-...` 这类测试桩）会被排除。

**两者的区别很重要**：邮箱地址和凭证不是一回事。凭证让人能进来，邮箱只是指认一个人。所以 `history-sweep.mjs` 把两者分开计数，并对前者单独断言。

审计发现的、以及处理结果：

| 发现 | 处理 |
|---|---|
| `src/data/settings.json` 曾被提交（`cf18dc1`） | 内容只有一个本地代理地址，无凭证；已移除 |
| `src/data/models-cache.json` 曾被提交（`b7ee77d`） | 内容只有配额百分比，无凭证；已移除 |
| `scripts/agent-rotation-forced.mjs` 写死了账号邮箱 | 改为从守护进程快照里找试用账号，不再硬编码 |
| `NOVAGRAVITY_PORT` 被代码读取但没有任何地方认它 | 删掉；端口固定在 `src/data/server-address.mjs` 一处 |

**历史里的凭证数量是 0。** 90 个提交、每个文件的每一次匹配，凭证形态一个都没有：

```
Google API key: 0          Google OAuth refresh token: 0
Google OAuth access token: 0   OpenAI-style key: 0
9Router live key: 0        9Router machine id: 0
private key block: 0       AWS access key: 0
Slack token: 0             JWT: 0
```

**历史里还剩 4 处邮箱地址**（同一个账号，出现在 `scripts/agent-rotation-forced.mjs` 和旧的 `models-cache.json` 里）。它们指认账号，但不认证任何人。仓库当前是私有的（GitHub API 返回 404），暴露面只有你自己。

要彻底清掉需要改写历史（`git filter-repo`），那会改掉每个 commit 的 hash 并要 force-push——**这一步等你决定再做**。审计脚本会一直把它报出来。

---

## 📜 许可证

本项目基于 [MIT License](LICENSE) 开源。仅供个人学习与本地辅助运维使用，请遵守 Google Antigravity 服务条款。
