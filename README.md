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

### 方式一：本地运行（标准终端）

```bash
git clone https://github.com/novaestellar/novagravity.git
cd novagravity

# 1. 运行自动化测试套件（验证环境与转换引擎）
npm test

# 2. 启动本地服务（绑定 127.0.0.1:7155 与 ::1:7155）
npm start
```

### 方式二：Windows 无窗口静默启动（推荐日常使用）

```powershell
# 在后台无控制台窗口启动服务
Start-Process wscript.exe "novagravity.vbs" -WorkingDirectory "D:\Labs\novagravity"
```

启动后在浏览器访问：👉 **`http://127.0.0.1:7155`**

### 环境变量配置（可选）

```bash
cp .env.example .env
```

服务启动时（`src/data/env-file.mjs`）会读取项目根目录下的 `.env`；文件不存在时一切照常运行，无需任何配置。已存在于真实环境变量中的值优先于文件内容，因此 shell 里导出的变量始终覆盖 `.env` 的写法。

可配置项见 `.env.example`：

| 变量 | 作用 | 默认值 |
|---|---|---|
| `NOVAGRAVITY_PLUGIN_DIR` | 指定 `opencode-antigravity-auth` 插件目录 | 自动扫描 `~/.cache/opencode/npm` |
| `NOVAGRAVITY_9ROUTER_BASE` | 9Router 管理接口地址 | `http://127.0.0.1:20128` |
| `NOVAGRAVITY_LOCAL_V1_BASE` | 注入给 9Router 的本地上游地址 | `http://127.0.0.1:7155/v1` |
| `NINEROUTER_NODE_API_KEY` | 注册到 9Router 的节点密钥（本网关不校验） | `sk-novagravity-local` |
| `NOVAGRAVITY_ACTIVITY_FILE` | 审计日志文件路径 | `src/data/activity.json` |

面板自身的设置（默认模型、温度、出口代理来源与地址）保存在 `~/.config/opencode/novagravity-settings.json`，**不在仓库内**——出口代理地址可能带有账号密码。`/api/action/settings` 返回的代理地址始终是脱敏形式（`http://***@host:port`）；在设置页原样保存不会覆盖掉真实地址。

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
- **`Accounts`**：账户池表格列出每个账号的邮箱、状态、套餐、项目与**出口 IP**。点击 **`Measure Egress IPs`** 会逐个账号测量其出口地址，并��共用同一出口 IP 的账号分组列出——这些账号在 Google 看来是可以互相关联的。测量结果保存在 vault 中，代理地址与凭据不会出现在任何接口返回里。
- **`Settings` → `Egress Proxy`**：选择账号访问 Google 的出口方式，三选一：
  - `Sticky session per account`（默认）：每个账号带各自的会话标识（`X-NP-Session`），代理为每个账号固定一个独立出口。默认地址 `http://127.0.0.1:8128`，即 novaipstar 的 sticky 监听端口（`gateway.py --port 1090 --http-port 8128 --mode sticky`）；若该端口未运行，需要先启动它，否则测量会失败。
  - `Shared rotating proxy`：所有账号共用同一个轮换代理。地址每次请求都会变化，账号之间无法区分。
  - `Per-account proxy`：每个账号使用自己配置的代理，未配置的账号回落到共用代理。

  代理地址填在同处的 `proxy address` 字段，其旁的 `Check proxy` 按钮会立即验证该代理是否真的在监听（代理不可达时测量会失败，因此值得先确认）。

  同处还有一个 `Route model traffic through the proxy` 开关，**默认关闭**。打开后，模型请求（`streamGenerateContent`）与账号健康探测会经由该账号自己的代理发出，Google 看到的就是该账号专属的出口地址；关闭时请求直接发出，更快，但所有账号共用同一个出口地址。实现上 Node 的 `fetch` 无法按请求选择代理（它在进程启动时就固定了代理，且拒绝外部 dispatcher），所以走代理的请求改用 `undici`；每个账号复用自己的连接池，隧道与 TLS 会话得以复用。实测开启与关闭的模型请求耗时中位数相差约 1%（交错 A/B、20 组样本），未出现失败。
- **`Models & Quotas`**：查看所有可用的 Antigravity 路由（如 `claude-opus-4-6-thinking`、`claude-sonnet-4-6`、`gemini-3.8-flash-high`、`gpt-oss-120b-medium` 等），包括 Max Tokens、Max Output、每模型配额进度条与重置倒计时。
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
│   │   └── json-io.mjs             # 带 BOM 容错的 JSON 读写
│   └── routes/
│       ├── actions.mjs             # 账号管理、OAuth、设置与测试接口
│       ├── openai.mjs              # OpenAI /v1 路由与流式分发
│       ├── openai-conversion.mjs   # OpenAI <-> Gemini 工具调用与签名转换器
│       ├── quota-refresh.mjs       # 配额自动刷新调度
│       └── status.mjs              # 状态输出防泄露过滤器
├── scripts/                        # 运维脚本 (故障注入、模型冒烟、回归基线)
└── tests/                          # 自动化测试套件 (433 项测试全覆盖)
```

---

## 🧪 测试与验证

运行全量单元测试验证所有核心模块（HTTP 安全边界、Token 脱敏、模型目录过滤、工具调用与签名缓存恢复、SSE 流式完整性、`.env` 载入优先级及 UI 规范）：

```bash
npm test
```

预期输出：`433 tests, 433 pass, 0 fail`。

---

## 📜 许可证

本项目基于 [MIT License](LICENSE) 开源。仅供个人学习与本地辅助运维使用，请遵守 Google Antigravity 服务条款。
