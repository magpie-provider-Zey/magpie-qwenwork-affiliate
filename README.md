<div align="center">

<img src="assets/icon.png" width="112" alt="千问办公 QwenWork">

# 千问办公 QwenWork for magpie

### 个人基础版 + 每月 500 积分：本机账号一键复用，自动签到，国内版与国际版一个插件。

[![version](https://img.shields.io/badge/version-0.6.2-local.2-111111)](CHANGELOG.md)
[![providers](https://img.shields.io/badge/providers-2-2f81f7)](#通道)
[![checkin](https://img.shields.io/badge/checkin-auto_checkin-6ea8fe)](#签到与插件选项)
[![license](https://img.shields.io/badge/license-MIT-111111)](LICENSE)

<sub>私人仓库 · 仅限受邀成员使用 · 基于 <code>MYCF711/magpie-qwenwork-affiliate</code> 0.5.1，吸收 <code>Johorion/magpie-qwenwork-affiliate</code> 0.6.0–0.6.2 修复 · 维护 <a href="https://github.com/Zey0829">Zey0829</a></sub>

</div>

---

> 非官方插件，与阿里巴巴 / 千问办公没有隶属或合作关系。
> 私人仓库，请勿外传或公开分发。

独立的 Magpie / OpenCode 供应商插件：不安装、不启动千问办公桌面客户端，通过官方 HTTP API 使用模型、复用本机已有账号，并在开启自动签到后领取个人基础版与 500 月度积分。

## 通道

| Provider id | 站点 | 说明 |
|---|---|---|
| `qwenwork-affiliate` | 千问办公国内版（官方 HTTP API） | 设备授权、模型目录、会话签发与会员活动；可复用本机已有 `qwenwork` 账号 |
| `qwenwork-intl` | `qwenwork.ai` / `gateway.qwenwork.ai` | 千问办公国际版；账号与国内版完全隔离，不接国内固定渠道、账号复用或桌面会员活动 |

### 国内版

- 设备授权、模型目录、会话签发和会员活动都通过官方 HTTP API 完成，不依赖桌面客户端。
- **复用已有账号**：自动发现本机 Magpie 已登录的 `qwenwork` 账号，按 UID 去重；复用时不重新打开浏览器。续期后会同步 `~/.config/magpie/plugin-auth.json` 中同 UID 的 QwenWork 记录（原子写，多进程仍可能最后写入覆盖）。
- **个人身份自动切换**：`should_redirect=true` 时调用官方 `/api/v1/adapter/auth/switch`，后续活动使用个人身份 token。
- **零模型消耗领取**：使用官方 materials 中的固定案例，校验 SHA256 后上报 session / turn，不生成模型答案。
- 国内版模型目录使用官方网关目录（登录前兜底为 `flash` / `pro` / `qwen3.8-max-preview`，显示名 `标准 · Flash` / `高级 · Pro` / `Qwen3.8-Max Preview`），不与国际版混用。

### 国际版

- 使用国际站自己的设备包装字段；`chat-modes` 里 `harness` 不是 `qoder-cli` 的模型走 **MaaS** 会话（先换票，再发到换票返回的 `base_url`），`qwork-*` 三个逻辑档走网关。
- 客户端请求头：MaaS 与网关聊天都带 `User-Agent: qoderwork/<version>`；国内版报 2.4.4（`2.4.4-26120201`）、国际版报 2.1.0（`2.1.0-26120204`），各自站点 `app` 常量分开，不互相借版本号。`X-QwenWork-App-Mode` 头两版都带；MaaS 另带 `X-Agent-Skills: qwenwork-router`。COSY 出口、额度、活动与探针都统一带官方客户端 UA，不再出现 `Qoder` 或宿主的 `magpie/<version>`。
- 认证与错误：MaaS 只有 401、明确的登录失效码 / 文本、或无错误 code 的 403 才按 `session_expired` 处理（清缓存重签一次，仍失败返回 401 + `X-Magpie-Sign-In: expired`）；带 code 的 403 风控 / 内容 / 权限按 403 分类透传，不误清凭据。402 / `balance_insufficient` 归额度（429 `rate_limited`，中文提示），404 → `model_not_found`，429 保留 `Retry-After`，5xx → `upstream_unavailable` / `upstream_timeout`。换票失败或网络异常直接映射为明确错误，不再带真实模型 key 回落网关。
- 目录缓存：`chat-modes` 按账号 TTL 缓存（默认 60 秒），并发请求 single-flight，失败回 last-good 快照（已选模型不从目录消失），没有 last-good 时退回 `qwork-*` 兜底表；解析容忍 `schema_version` 缺失或变化，按 key 去重。目录按账号可用性过滤（`enable:false` / `visible:false` / `presentation.visible:false` / `is_visible` / `isVisible` / `available:false` / `allowed:false` / `hasAccess:false` / `hasPermission:false` / `disabled:true` 等明确不可用字段，布尔值大小写稳健；带套餐白名单（`plans` / `allowed_plans`）或 `required_plan` 时一并校验，拿不到账号 plan 时两者都保守判不可用，plan 对象取 `name`），过滤结果为空才回退完整目录（回退时已知显式禁用 key 仍本地 400 拦截）；`loader` 对账号目录快照里不存在的 MaaS key 返回 404 `model_not_found`，不送 MaaS 也不回落网关。目录成功但没有 MaaS key（空集合）时同样拦截陈旧/禁用 key；无快照的首次请求放行。
- 上下文与输出：真实上下文 >= 1,000,000 的模型统一写 `limit.context = 1,000,000`（前端显示 `1M`，不写 1,048,576 让前端变 `1.0M`），不写 K tag；< 1,000,000 保留真实 `limit.context` 并写模型 tag `Math.round(context/1000)+"K"`（如 `900K`、`500K`；静态已知真实值如 131072 → `131K`）。未知上下文省略 `limit.context`，不写 0。已有非上下文 tag 合并为 `500K · 原tag`（≤16 字），满 1M 时清掉上下文 K tag 但保留原 tag。`context_config` 最大窗口优先于 `max_input_tokens`（后者只是默认请求上限）；`limit.output` 只在 `max_output_tokens` / `max_tokens` 有正值时写入，不猜。
- 回显与 SSE：MaaS 与网关回落路径共用 `src/intl-echo.mjs` 规则——等价回声 / 旧别名 / 目录显示名 / 静态已知显示名回写为请求的公开 id，未知上游值原样透传；等价关系来自 `src/intl-model-ids.mjs`（公开 id / 旧别名 / 上游 key 同组）。宿主按模型记录 `api.id`（如 `deepseek-flash`）传 `body.model` 时，非流式 JSON 与 SSE 的响应 `model` 也归一为公开 id `deepseek-v4.1-flash-1017`，出站请求体仍用上游 key；真实换模型（如 `glm-5.3`、`kimi-k3.1-pro`）原样透传。200 响应即使缺 `content-type`，嗅探为 JSON/SSE 时也做回显归一（嗅探受 `firstByteTimeoutMs` / `idleTimeoutMs` 约束），改写后的响应补正确 `content-type`（`application/json` 或 `text/event-stream`）。宿主按响应 `model` 记录 `usage.served`，与公开 id 一致。SSE 逐行缓冲保留 LF/CRLF/空行，干净结束缺 `[DONE]` 时补齐，`reasoning_content` 与 `reasoning` 双写。
- 请求韧性：MaaS mint 按账号 single-flight、尊重 `ttl_ms`、缺 `expires_at_ms` 时用保守 TTL（最多 10 分钟）；聊天非流 / 首包默认 120 秒、SSE 空闲 300 秒，超时返回 `upstream_timeout` 或 504 错误帧；有每账号节流、并发上限与 429/403 冷却。
- 脱敏：`src/redact.mjs` 覆盖 Bearer / Authorization / Cookie / JWT / token 字段 / sk- key 等模式，错误文本与上游截断文本先脱敏再输出。

### 环境变量（国际版）

| 环境变量 | 默认 | 说明 |
|---|---:|---|
| `QWENWORK_INTL_CHAT_MODES_TTL_MS` | 60000 | `chat-modes` 目录缓存 TTL |
| `QWENWORK_INTL_MIN_INTERVAL_MS` | 250 | 同账号请求最小间隔 |
| `QWENWORK_INTL_CONCURRENCY` | 2 | 每账号并发上限 |
| `QWENWORK_INTL_GLOBAL_CONCURRENCY` | 6 | 全局并发上限 |
| `QWENWORK_INTL_COOLDOWN_429_MS` | 60000 | 429 后账号冷却 |
| `QWENWORK_INTL_COOLDOWN_403_MS` | 600000 | 403 风控 / 拒绝后账号冷却 |
| `QWENWORK_INTL_MAX_COOLDOWN_MS` | 1800000 | 冷却上限 |

## 模型目录

登录前与目录读取失败时，`qwenwork-intl` 的兜底模型表（来自 `src/vendor/qoder.mjs` 的 `QWENWORK_INTL_MODELS`）：

| id | 显示名 | 来源 | 通道 | 上下文 | efforts | 图片 |
|---|---|---|---|---|---|---|
| `qwork-advanced` | Pro · qwork-advanced | 静态兜底 + 网关目录 | 网关 | 以网关目录为准（真实 >=1M 归一为 1,000,000） | 由目录字段决定 | 否 |
| `qwork-auto` | Standard｜Qwen3.8-Flash · qwork-auto | 静态兜底 + 网关目录 | 网关 | 以网关目录为准（真实 >=1M 归一为 1,000,000） | 由目录字段决定 | 否 |
| `qwork-ultimate` | Flagship · qwork-ultimate | 静态兜底 + 网关目录 | 网关 | 以网关目录为准（如 900,000 → tag `900K`） | 由目录字段决定 | 否 |

登录后，`/api/desktop/chat-modes` 返回的模型按 `harness != qoder-cli` 合并进目录（字段 `key` / `i18n.display_name` / `context_config`（优先）或 `max_input_tokens` / `max_output_tokens` / `thinking_config.efforts` / `is_vl`）。目录包含 3 个 `qwork-*` 逻辑档与 `chat-modes` 返回的模型，重复 key 按 key 去重。目录只列出干净公开 id；显示名的字母数字串包含公开 id 的字母数字串（忽略大小写与标点），同供应商不重名。下表为目录映射示例，实际条目与字段以账号 `chat-modes` 返回为准：

| 公开 id | 上游 key（`apiId` / `api.id`） | 显示名 | 来源 | 通道 | 上下文 | efforts | 图片 |
|---|---|---|---|---|---|---|---|
| `deepseek-v4.1-flash-1017` | `deepseek-flash` | DeepSeek V4.1 Flash 1017 | `chat-modes` | MaaS | 1,000,000（前端显示 1M，无 K tag） | `chat-modes` 字段 | `chat-modes` 字段 |
| `glm-5.3` | `glm-5.3` | GLM-5.3（以目录为准） | `chat-modes` | MaaS | 1,000,000（前端显示 1M） | `chat-modes` 字段 | `chat-modes` 字段 |
| `minimax-m4` | `minimax-m4` | MiniMax-M4 | `chat-modes` | MaaS | 500,000，tag `500K` | `chat-modes` 字段 | `chat-modes` 字段 |
| `qwen3.8-flash` | `qwen3.8-flash` | Qwen3.8 Flash（以目录为准） | `chat-modes` | MaaS | 以目录为准（>=1M 归一 1,000,000；<1M 写 K tag） | `chat-modes` 字段 | `chat-modes` 字段 |
| `kimi-k3.1-pro` | `kimi-k3.1-pro` | Kimi K3.1 Pro（以目录为准） | `chat-modes` | MaaS | 以目录为准 | `chat-modes` 字段 | `chat-modes` 字段 |

- 上下文与 tag：真实上下文 >= 1,000,000 统一写 `limit.context = 1,000,000`（不写 1,048,576，避免前端 `ctxShort` 渲染成 `1.0M`），不加 K tag；< 1,000,000 保留真实值并写 tag `Math.round(context/1000)+"K"`（如 900,000 → `900K`、500,000 → `500K`、400,000 → `400K`、259,000 → `259K`）。未知上下文省略 `limit.context`（不写 0）；静态已知真实值可用（如 131072 → `limit.context = 131072` + tag `131K`）。模型已有非上下文 tag 时合并为 `500K · 原tag`（≤16 字）；满 1M 时清掉上下文 K tag 但保留原 tag。`limit.output` 只在上游 `max_output_tokens` / `max_tokens` 有正值时写入。每次 `chat-modes` 合并会读取并合并已有 `provider.models[id].tag`（含网关目录/旧配置 tag）；网关列表失败落入 fallback 且 base 已有同 id 时也会刷新 `limit` / `tag`，不再跳过。
- 可用性：`enable:false` / `visible:false` / `presentation.visible:false` / `is_visible` / `isVisible` / `available:false` / `allowed:false` / `hasAccess:false` / `hasPermission:false` / `disabled:true` / `status=disabled` 等明确不可用条目先过滤（布尔/字段名大小写稳健），过滤结果为空才回退完整目录；`plans` / `allowed_plans` 白名单与 `required_plan` 在拿不到 plan 时都保守判不可用，plan 对象取 `name`；`loader` 对账号目录快照里不存在的 MaaS key 返回 404 `model_not_found`，目录过滤为空回退时已知显式禁用 key 仍本地 400 拦截，目录成功但没有 MaaS key（空集合）时同样拦截，无快照首次请求放行。`config` 钩子把旧的持久化 key `deepseek-flash` 迁到公开 id `deepseek-v4.1-flash-1017` 并使用公开显示名。
- 旧公开 id `deepseek-flash` 仍可作为请求别名；MaaS 请求体与网关回落都会把新/旧公开 id 映射回上游 key `deepseek-flash`；回显/SSE 等价规则把上游 key 与目录显示名（含 `DeepSeek-V4.1-Flash`）回写为请求的公开 id，不依赖 `provider.models` 先执行。
- 国际版积分是任务使用额度：Free 计划包含注册奖励和每日登录奖励。目录里的 `price_factor=0` 不代表不扣积分，因此插件不把三个 `qwork-*` 模型标成“免费”；未确认的倍率留空。
- 国内版 `qwenwork-affiliate` 使用官方网关目录（登录前兜底 `flash` / `pro` / `qwen3.8-max-preview`，显示名同上）；登录后按账号目录的可用字段过滤，过滤结果为空才回退完整目录，静态兜底表不作为账号真实可用结论。上下文/tag 与输出规则同国际版。

## 登录与续期

- 本机已有 `qwenwork` 账号时，在添加账号页面选择对应的 **Reuse QwenWork · 账号名**；复用按 UID 去重，不重新打开浏览器。
- 没有可复用账号时，选择 **Sign in with QwenWork**，在官方页面完成授权。
- 国内版续期后会同步本机 `~/.config/magpie/plugin-auth.json` 中的同 UID QwenWork 记录。
- 国际版 MaaS 换票按账号 single-flight，尊重返回的 `ttl_ms`；缺 `expires_at_ms` 时用保守 TTL（最多 10 分钟）。请求头版本来自国际版客户端常量（`2.1.0 / 2.1.0-26120204`）；国内版站点 `app` 为 `2.4.4 / 2.4.4-26120201`。
- 出站节奏与冷却：国内／国际共用一个 `pacedFetch`（`src/paced-fetch.mjs` + `src/pacing.mjs`）——同账号串行 + 300ms 最小间隔 + 0–200ms 抖动；429 / 503 按 `Retry-After` 冻结该账号并本地回 429 `rate_limited`；额度类错误（`balance_insufficient` / `insufficient_quota` 等）原样透传、不冷却。流式响应原样交回宿主。
- 归因渠道：`DEFAULT_ATTRIBUTION_ID` 为官网直发哨兵 `website`（不挂任何推广渠道）；`withAttribution` 遇到哨兵原样返回官方登录 URL，不追加 `utm_source` / `utm_medium` / `utm_campaign`。

## 额度

- 国内版：会员状态与套餐来自账号接口；个人基础版附带每月 500 积分。精确余额数值不写进 README。
- 国际版：积分是任务使用额度，Free 计划包含注册奖励与每日登录奖励；`price_factor=0` 不代表免费。

## 签到与插件选项

| 位置 | key | 默认 | 说明 |
|---|---|---|---|
| `qwenwork-affiliate` 插件选项 | `auto_checkin` | `false` | 开启后由宿主的每日自动签到或每账号“立即签到”调用 `auth.checkin`；关闭时 `auth.checkin` 立即返回 `inactive` 且不发网络请求。开关在调用点实时读取 |

- 宿主负责调度，插件不创建额外定时器。
- 多账号签到串行执行并带随机抖动；遇到验证码 / 滑块如实返回 `captcha`，不代解。
- 完成自动跳过：`qwen-office-basic` 且订阅有效时只读套餐，不再调用 claim、ensure 或 replay。
- 只有官方 claim 返回 `succeeded`，或套餐接口确认个人基础版已生效，才记为已领取；`eligible`、`processing` 和网络错误都不会冒充到账。首次 claim 的 5xx / 网络 / 超时不会被误报成“不符合资格”。
- 国际版 `qwenwork-intl` 没有插件选项。

签到流程：

```text
读取 account-context
→ 已是个人基础版：跳过

claim
→ 已完成：结束
→ 未完成：ensure

should_redirect=true
→ adapter/auth/switch（target=c）

materials + SHA256
→ 官方案例 session / turn 上报
→ claim
→ processing 时由宿主按 until 复查
```

## 安装与测试

```bash
magpie plugin add github:magpie-provider-Zey/magpie-qwenwork-affiliate
```

仓库是私有的，本机 git 需要具备对应 GitHub 授权，例如先执行 `gh auth login`。

```bash
npm test                        # → node scripts/test-guard.mjs：先确认 tests/ 下有用例再逐个运行 node --test；缺失或 0 条用例时以 exit 1 失败
node scripts/check-error-codes.mjs .
node scripts/check-ua.mjs .
node scripts/check.mjs
```

- 包内 `tests/` 包含 `intl-maas`、`intl-errors`、`intl-echo`、`intl-gate`、`intl-loader`、`checkin`、`vendor-gateway`、`static` 测试文件。
- `.github/workflows/release.yml` 在 CI checkout 没有 `tests/` 时跳过 `npm test` 并打印原因，本地测试仍保留；`scripts/check-docs.mjs` 需要 git 仓库。

## 目录结构

```text
index.mjs               九钩装配、国内账号复用/签到与国际版 MaaS 包装入口
src/intl-maas.mjs       国际版 MaaS 换票、chat-modes 目录缓存与请求体解析
src/intl-model-ids.mjs  国际版公开模型 id 映射（干净 slug ↔ 上游 key ↔ 旧别名）
src/intl-errors.mjs     上游错误分类、中文提示与响应构造
src/intl-echo.mjs       回显修正、SSE 行缓冲与 reasoning 双写
src/request-gate.mjs    并发上限、节流与 429/403 冷却
src/pacing.mjs          出站节奏器（同账号串行 + 抖动）与 429/503 冷却表
src/paced-fetch.mjs     国内外共用的 loader.fetch 包装（节奏 + 冷却；额度错不冷却）
src/redact.mjs          凭据与敏感字段脱敏
src/campaign.mjs        国内会员状态、个人身份切换、官方案例回放与 claim
src/checkin.mjs         签到入口
src/qwenwork-import.mjs 复用本机 QwenWork 账号
src/vendor/qoder.mjs    设备授权、模型和聊天协议基线
docs/protocol.md        协议与判据
docs/verification.md    离线、生产接口与真实账号验证说明
scripts/test-guard.mjs  拒绝空测试运行的测试入口
tests/                  可执行测试套件
```

协议与判据见 [docs/protocol.md](docs/protocol.md)，验证说明见 [docs/verification.md](docs/verification.md)。

## 已知限制

- **网关回落回显**：已映射模型路由到 MaaS；网关回落分支（`qwork-*`）的响应 `model` 回写请求 id。
- **403 判据依赖响应 body**：带 `code` 的 403 归风控 / 内容 / 权限；空 body 或无 `code` 的 403 按契约 `ERROR-CODES.md` 视为登录失效。
- **目录缓存延迟**：`chat-modes` 默认缓存 60 秒，新上架模式最多延迟一分钟才进入模型列表。
- **不可达模块未删**：仓库保留 28 个从 `index.mjs` 不可达的 `src/` 模块并打包在发布包内，评审时以入口导入图为准。
- **静态门禁与 CI**：release.yml 的 CI 在没有 `tests/` 的 checkout 上会显式跳过 `npm test`，不代表 CI 跑过本地测试。
- **国内续期同步**：续期后同步 `plugin-auth.json` 为原子写，但多进程仍可能最后写入覆盖。

## 回滚

```bash
magpie plugin rm magpie-qwenwork-affiliate
```

回滚只移除本插件及其账号，不删除原 `qwenwork` 渠道，也不修改全局代理。

## 许可与来源

MIT，见 [LICENSE](LICENSE)。来源与修改见 [NOTICE.md](NOTICE.md) 与 [PROVENANCE.md](PROVENANCE.md)，变更记录见 [CHANGELOG.md](CHANGELOG.md)。`src/vendor/qoder.mjs` 来自 `magpie-community/plugins` 的 `packages/qoder`（MIT），再往上引用 `ufec/CLIProxyAPI`（MIT），许可全文随附在 `src/vendor/LICENSE-magpie-community-plugins` 与 `src/vendor/LICENSE-CLIProxyAPI`。
