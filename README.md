# 千问办公 QwenWork

功能包括：免费领个人基础版与 500 月度积分、复用本机已有 QwenWork 账号、按需自动签到，以及脱离桌面客户端使用模型。

独立的 Magpie / OpenCode 供应商插件：不安装、不启动千问办公桌面客户端，通过官方 HTTP API 使用模型、复用本机已有账号，并在开启自动签到后领取个人基础版与 500 月度积分。

> 2026-11-21 实测：本机三个独立 QwenWork 账号均为 `qwen-office-basic / 个人基础版`，每个账号均有 500 月度积分。已完成账号再次签到只读套餐并跳过，不重复回放。证据见 [验证记录](./docs/verification.md)。

## 功能

- **脱离桌面客户端**：设备授权、模型目录、会话签发和会员活动均通过官方 HTTP API 完成。
- **复用已有账号**：自动发现本机 Magpie 已登录的 `qwenwork` 账号，按 UID 去重；复用时不重新打开浏览器。
- **自动签到默认关闭**：国内版在插件选项里提供 `auto_checkin` 开关（默认关），开启后由宿主的每日自动签到或每账号“立即签到”调用 `auth.checkin`。多账号签到串行执行并带随机抖动，遇到验证码/滑块如实返回 `captcha`，不代解。
- **完成自动跳过**：`qwen-office-basic` 且订阅有效时只读套餐，不再调用 claim、ensure 或 replay。
- **个人身份自动切换**：`should_redirect=true` 时调用官方 `/api/v1/adapter/auth/switch`，后续活动使用个人身份 token。
- **零模型消耗领取**：使用官方 materials 中的固定案例，校验 SHA256 后上报 session / turn，不生成模型答案。

## 国际版

`qwenwork-intl`（千问办公国际版 QwenWork Intl）接入 `qwenwork.ai` 与 `gateway.qwenwork.ai`，使用国际站自己的设备包装字段。国际版不接国内固定渠道、已有账号复用或桌面会员活动，账号与国内版完全隔离。

国际版积分是任务使用额度：Free 计划包含注册奖励和每日登录奖励。目录中的 `price_factor=0` 不代表不扣积分，因此插件不把三个模型标成“免费”；未确认的倍率留空。

- **模型通道**：`chat-modes` 里 `harness` 不是 `qoder-cli` 的真实模型走 MaaS 会话（先换票，再发到换票返回的 `base_url`）；`qwork-*` 三个逻辑档仍走网关。
- **认证与错误**：MaaS 只有 401、明确登录失效码/文本、或无错误 code 的 403 才按 `session_expired` 处理（清缓存重签一次，仍失败返回 401 + `X-Magpie-Sign-In: expired`）；带 code 的 403 风控/内容/权限按 403 分类透传，不误清凭据。402/`balance_insufficient` 归额度（429 `rate_limited`，中文提示），404 → `model_not_found`，429 保留 `Retry-After`，5xx → `upstream_unavailable` / `upstream_timeout`。换票失败或网络异常直接映射为明确错误，不再带真实模型 key 回落网关。
- **目录缓存**：`chat-modes` 按账号 TTL 缓存（默认 60 秒），并发请求 single-flight，失败回 last-good 快照（已选模型不从目录消失），没有 last-good 时退回 `qwork-*` 兜底表；解析容忍 `schema_version` 缺失或变化，按 key 去重。
- **回显与 SSE**：MaaS 与网关 `qwork-*` 路径共用 `src/intl-echo.mjs` 规则——只把等价回声/目录显示名回写请求的 magpie id，未知上游值原样透传；SSE 逐行缓冲保留 LF/CRLF/空行，干净结束缺 `[DONE]` 时补齐，`reasoning_content` 与 `reasoning` 双写。
- **请求韧性**：MaaS mint 按账号 single-flight、尊重 `ttl_ms`、缺 `expires_at_ms` 用保守 TTL（最多 10 分钟）；聊天非流/首包默认 120 秒、SSE 空闲 300 秒，超时返回 `upstream_timeout` 或 504 错误帧；有每账号节流、并发上限和 429/403 冷却。
- **脱敏与中文提示**：`src/redact.mjs` 覆盖 Bearer/Authorization/Cookie/JWT/token 字段/sk- key 等模式，所有错误文本与上游截断文本先脱敏再输出。
- **客户端请求头**：MaaS 与网关聊天都带 `User-Agent: qoderwork/<version>`；版本号收敛在 `src/vendor/qoder.mjs` 导出的 `QWENWORK_APP` 单一常量。

## 模型表

登录前与目录读取失败时，`qwenwork-intl` 的兜底模型表（来自 `src/vendor/qoder.mjs` 的 `QWENWORK_INTL_MODELS`）：

| id | 显示名 | 来源 | 通道 | 上下文 | efforts | 图片 |
|---|---|---|---|---|---|---|
| `qwork-advanced` | Pro | 静态兜底 + 网关目录 | 网关 | 以网关目录为准 | 由目录字段决定 | 否 |
| `qwork-auto` | Standard | 静态兜底 + 网关目录 | 网关 | 以网关目录为准 | 由目录字段决定 | 否 |
| `qwork-ultimate` | Flagship | 静态兜底 + 网关目录 | 网关 | 以网关目录为准 | 由目录字段决定 | 否 |

登录后，`/api/desktop/chat-modes` 返回的真实模型按 `harness != qoder-cli` 合并进目录（字段 `key` / `i18n.display_name` / `max_input_tokens` 或 `context_config` / `thinking_config.efforts` / `is_vl`）。已知条目示例（完整 11 条以线上目录为准，重复 key 按 key 去重）：

| id（key） | 显示名 | 来源 | 通道 | 上下文 | efforts | 图片 |
|---|---|---|---|---|---|---|
| `deepseek-flash` | DeepSeek-V4.1-Flash | `chat-modes` | MaaS | `chat-modes` 字段 | `chat-modes` 字段 | `chat-modes` 字段 |
| `glm-5.3` | GLM-5.3（以目录为准） | `chat-modes` | MaaS | `chat-modes` 字段 | `chat-modes` 字段 | `chat-modes` 字段 |
| `kimi-k3.1-pro` | Kimi K3.1 Pro（以目录为准） | `chat-modes` | MaaS | `chat-modes` 字段 | `chat-modes` 字段 | `chat-modes` 字段 |

国内版 `qwenwork-affiliate` 继续使用官方网关目录（`flash` / `pro` / `qwen3.8-max-preview` 为登录前兜底），不与国际版混用。

## 插件选项与环境变量

| 位置 | key | 默认 | 说明 |
|---|---|---|---|
| `qwenwork-affiliate` 插件选项 | `auto_checkin` | `false` | 开启后宿主每日自动执行会员福利签到；关闭时 `auth.checkin` 立即返回 `inactive` 且不发网络请求。开关在调用点实时读取 |

国际版 `qwenwork-intl` 没有插件选项。MaaS 节流参数可用环境变量调整（单位毫秒/个数）：

| 环境变量 | 默认 | 说明 |
|---|---:|---|
| `QWENWORK_INTL_CHAT_MODES_TTL_MS` | 60000 | `chat-modes` 目录缓存 TTL |
| `QWENWORK_INTL_MIN_INTERVAL_MS` | 250 | 同账号请求最小间隔 |
| `QWENWORK_INTL_CONCURRENCY` | 2 | 每账号并发上限 |
| `QWENWORK_INTL_GLOBAL_CONCURRENCY` | 6 | 全局并发上限 |
| `QWENWORK_INTL_COOLDOWN_429_MS` | 60000 | 429 后账号冷却 |
| `QWENWORK_INTL_COOLDOWN_403_MS` | 600000 | 403 风控/拒绝后账号冷却 |
| `QWENWORK_INTL_MAX_COOLDOWN_MS` | 1800000 | 冷却上限 |

## 安装

```bash
magpie plugin add MYCF711/magpie-qwenwork-affiliate
```

本机已有 `qwenwork` 账号时，在添加账号页面选择对应的 **Reuse QwenWork · 账号名**。没有可复用账号时，选择 **Sign in with QwenWork**，在官方页面完成授权。

自动签到默认关闭；需要在插件选项打开 `auto_checkin`。宿主负责调度，插件不创建额外定时器。

## 自动签到流程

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

只有官方 claim 返回 `succeeded`，或套餐接口确认个人基础版已生效，才记为已领取。`eligible`、`processing` 和网络错误都不会冒充到账。首次 claim 的 5xx/网络/超时不会被误报成“不符合资格”；验证码/滑块返回 `outcome: "captcha"` 并提示到官方客户端手动完成。

## 本机验证

| 账号 | 套餐 | 月度积分 |
|---|---|---|
| 国内账号（3 个） | 个人基础版 | 500 |

- Provider：`qwenwork-affiliate`（国内）、`qwenwork-intl`（国际）
- 账户余额等精确数值不再写入 README；历史记录见 [验证记录](./docs/verification.md)
- Magpie `/v1/models`：HTTP 200；全局代理保持 `direct`

## 测试

```bash
npm test
# → node scripts/test-guard.mjs：先确认 tests/ 下确有用例，再逐个运行 node --test；
#    tests/ 缺失或 0 条用例时以 exit 1 失败，避免空跑静默通过。
node scripts/check-error-codes.mjs .
node scripts/check-ua.mjs .
node scripts/check.mjs   # 既有 1 项失败：上游仓库无 .github/release.yml
```

当前包内 `tests/` 有 `intl-maas`、`intl-errors`、`intl-echo`、`intl-gate`、`intl-loader`、`checkin`、`vendor-gateway`、`static` 测试文件；2026-12-17 实测见 [验证记录](./docs/verification.md)。

## 已知限制

- **客户端版本未升级**：`QWENWORK_APP` 仍为 `1.2.1 / 1.2.1-26092107`；社区已有 2.7.1 指纹，升级需要真机实测，本轮未做。
- **MaaS 真机覆盖有限**：402/403/404/429/5xx 分类、mint 单飞、SSE 帧形态、超时与冷却均由 mock 测试覆盖；真机只做过 2026-12-17 reload 后 `qwenwork-intl/deepseek-flash` 最小 HTTP 200 探测，不能替代真实错误与流式帧验证。
- **403 判据依赖响应 body**：带 `code` 的 403 归风控/内容/权限；空 body 或无 `code` 的 403 按契约 `ERROR-CODES.md` 视为登录失效。
- **目录缓存延迟**：`chat-modes` 默认缓存 60 秒，新上架模式最多延迟一分钟出现在模型列表。
- **不可达模块未删**：仓库仍有 28 个从 `index.mjs` 不可达的 `src/` 模块打包在发布包内，本轮不删除，评审时请以入口导入图为准。
- **静态门禁既有失败**：`scripts/check.mjs` 因上游仓库没有 `.github/release.yml` 失败 1 项；`scripts/check-docs.mjs` 需要 git 仓库。
- **国内续期同步**：国内版续期后会同步本机 `~/.config/magpie/plugin-auth.json` 中的同 UID QwenWork 记录（原子写，但多进程仍可能最后写入覆盖）。

## 文件

- `index.mjs`：九钩装配、国内账号复用/签到与国际版 MaaS 包装入口
- `src/intl-maas.mjs`：国际版 MaaS 换票、`chat-modes` 目录缓存与请求体解析
- `src/intl-errors.mjs`：上游错误分类、中文提示与响应构造
- `src/intl-echo.mjs`：回显修正、SSE 行缓冲与 reasoning 双写
- `src/request-gate.mjs`：并发上限、节流与 429/403 冷却
- `src/redact.mjs`：凭据与敏感字段脱敏
- `src/campaign.mjs`：国内会员状态、个人身份切换、官方案例回放与 claim
- `src/vendor/qoder.mjs`：设备授权、模型和聊天协议基线
- `scripts/test-guard.mjs`：拒绝空测试运行的测试入口
- `tests/`：可执行测试套件
- `docs/protocol.md`：协议与判据
- `docs/verification.md`：离线、生产接口和真实账号验收

## 回滚

```bash
magpie plugin rm magpie-qwenwork-affiliate
```

回滚只移除本插件及其账号，不删除原 `qwenwork` 渠道，也不修改全局代理。账号复用前的本机备份路径记录在交接文档中。
