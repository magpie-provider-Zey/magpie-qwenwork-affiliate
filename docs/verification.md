# 验证记录

更新时间：2026-12-18（Asia/Shanghai）。本页区分离线测试、公开接口和真实账号验收；历史 2026-11-21 的生产账号记录保留在下方并标为历史。

## 1. 离线与静态门禁（2026-12-18 实测）

| 项目 | 命令 | 结果 |
|---|---|---|
| 全量测试（含 0 测试守卫） | `npm test`（`node scripts/test-guard.mjs`） | 92 pass / 0 fail / exit 0（8 个测试文件；见下） |
| 测试守卫负例 | 临时空目录运行 `node scripts/test-guard.mjs <empty>` | exit 1，拒绝空跑 |
| 错误码词表 | `node scripts/check-error-codes.mjs .` | 扫描 44 文件，失败 0，exit 0 |
| User-Agent | `node scripts/check-ua.mjs .` | 失败 0 / 警告 0，exit 0 |
| 合规 | `node scripts/check.mjs`（或 `npm run check`） | 通过 48 / 警告 0 / 失败 0，exit 0（`.github/workflows/release.yml` 已补齐） |
| 文档时效 | `node scripts/check-docs.mjs` | 失败 1（4 条既有失效链接指向不存在的 `tests/*.test.mjs`），exit 1，未作为通过依据 |
| 隐私 | `node scripts/privacy-scan.mjs` | PASS，0 处 |

测试文件：`tests/intl-maas.test.mjs`、`tests/intl-errors.test.mjs`、`tests/intl-echo.test.mjs`、`tests/intl-gate.test.mjs`、`tests/intl-loader.test.mjs`、`tests/checkin.test.mjs`、`tests/vendor-gateway.test.mjs`、`tests/static.test.mjs`。

覆盖要点：
- MaaS 401 清缓存重签一次/二次失败 `session_expired + X-Magpie-Sign-In: expired`；mint 错误映射（401/402/403 风控/404/429 `Retry-After`/5xx/非 JSON/缺字段/session_id 不一致）；`ttl_ms` 与缺失 `expires_at_ms` 的保守 TTL；mint 单飞。
- MaaS 聊天响应分类：402/`balance_insufficient` → 429 `rate_limited` 额度中文提示；404 → `model_not_found`；429 保留 `Retry-After`；5xx → `upstream_unavailable`/`upstream_timeout`。
- 403 分流：带 code 的风控/内容/权限 403 不置 `expired`、不清缓存、不重签；403 空 body/登录失效码/文本 → `session_expired`。
- `chat-modes` 解析容错 `schema_version`、按 key 去重、TTL 缓存、single-flight、last-good；兜底模型表仅 `qwork-*`；UA 共享 `QWENWORK_APP`；`Request`/`Buffer`/`Uint8Array` body。
- 回显与 SSE：仅等价回声/显示名回写请求 id，未知值透传；LF/CRLF/空行、chunk 断行、缺 `[DONE]` 补齐、reasoning 双写；首包/空闲超时输出 504 错误帧。
- 节流闸：每账号/全局并发、最小间隔、429/403 冷却与上限、排队中止。
- 国内签到：`auto_checkin` 默认关闭、调用点实时读开关、跨账号串行+抖动、验证码如实返回 `captcha`、首次 claim 5xx 不误报 `ineligible`。
- 网关 `failure()` 403/429/404/5xx 语义 code 与中文提示、脱敏；网关回显走同一 `echoModelFor` 规则。
- 公开模型 id 清理（2026-12-17 第三轮，离线 mock）：`qwenwork-intl` 目录只列 `deepseek-v4.1-flash-1017`（显示名 `DeepSeek V4.1 Flash 1017`，`apiId`/`api.id` 保留 `deepseek-flash`）；旧 id `deepseek-flash` 仍可作请求别名；MaaS 请求体与网关回落映射回 `deepseek-flash`；回显/SSE 对新 id、旧别名、目录显示名等价改写；`deepseek-v4.1-flash-1017` 未在运行中的宿主与真机请求验证（未验证）。
- 回显归一（2026-12-17 第四轮，离线 mock）：宿主按模型记录 `api.id` 传 `deepseek-flash` 作 `body.model` 时，MaaS 非流式/SSE 与网关回落响应 `model` 归一为公开 id `deepseek-v4.1-flash-1017`，出站请求体保持 `deepseek-flash`；公开 id（裸写与 `qwenwork-intl/` 前缀）同样回显公开 id；真实换模型（`glm-5.3`、`kimi-k3.1-pro`）原样透传；运行中的 3425 宿主与真机请求未验证（未验证）。
- 上下文/tag、可用性过滤与回显补强（2026-12-18 第五轮，离线 mock）：
  - 1,048,576 → `limit.context = 1,000,000` 且无 K tag；900,000 / 500,000 / 400,000 / 259,000 / 116,000 / 40,000 保留真实上下文并写 `900K` / `500K` / `400K` / `259K` / `116K` / `40K` tag；已有非上下文 tag 合并为 `500K · 原tag` 且 ≤16 字；满 1M 时清掉上下文 K tag、保留原 tag。
  - `context_config` 最大窗口优先于 `max_input_tokens`（修正旧断言）；`modeOutput` / `modelInfo` 读取 `max_output_tokens` / `max_tokens`，有正值才写 `limit.output`。
  - `parseChatModes`、`modelInfos`、`provider.models` 按 `enable` / `visible` / `available` / `allowed` / `disabled` / `status` 等字段过滤；过滤结果为空时回退完整目录；`loader` 用 `isMaasChatModel(model, knownKeys)` 拒绝陈旧/禁用 key 并返回 404 `model_not_found`，不发 mint / 上游请求。
  - 首次请求（未调用 `provider.models`）收到 `DeepSeek-V4.1-Flash` / `deepseek-flash` 回声仍归一为公开 id；200 响应缺 `content-type` 时嗅探 JSON/SSE 后改写；网关回落 `qwork-*` mock 列表 + SSE 回显请求 id。
  - 显示名：`qwork-advanced` / `qwork-auto` / `qwork-ultimate` 与国内 `flash` / `pro` / `qwen3.8-max-preview` 显示名的字母数字串包含公开 id 且同供应商不重名；`config` 钩子刷新旧 `was.models` 的 `limit.context` / `tag` / 显示名。
  - 本轮未重启宿主、未执行 `magpie plugin off/on`、未发真实请求；真机目录与回显复测未验证。
  - 第五轮复核修复（2026-12-18，离线 mock）：`provider.models` 实时合并读取并合并已有 `provider.models[id].tag`，网关目录失败 fallback 且 base 已有同 id 时刷新 `limit`/`tag`；`config` 把旧持久化 key `deepseek-flash` 迁到 `deepseek-v4.1-flash-1017` 并用公开显示名；未知上下文省略 `limit.context`，静态已知值（如 131072 → `131K`）保留；可用性覆盖 `presentation.visible:false`、`is_visible`/`isVisible`、`hasAccess`/`hasPermission`、大小写稳健布尔，`required_plan` 无 plan 保守判不可用，`parseChatModes` plan 对象取 `name`；缺 `content-type` 的 200 嗅探受 `firstByteTimeoutMs`/`idleTimeoutMs` 约束并补正确 `content-type`；`knownKeysFor` 区分无快照（放行）与目录成功但 MaaS key 为空（空集合拦截）；补齐 `.github/workflows/release.yml` 后 `npm run check` 48 通过 / 0 失败。真机账号可用性字段与真实网关目录 tag 仍未验证。
  - 第六轮复核修复（2026-12-18，离线 mock）：`composeModelTag` 全部截断分支按 code point（emoji 不切孤立代理）；`plans` / `allowed_plans` 白名单在 plan 未知时保守判不可用；`parseChatModes` 输出并缓存 `availableKeys` / `disabledKeys` / `fallback`，目录过滤为空回退显示完整目录时已知显式禁用 key 仍本地 400（`model_not_found`）拦截，不送 MaaS；非流式 JSON body 与缺 `content-type` 的 200 嗅探都传 `firstByteTimeoutMs` / `idleTimeoutMs` 并受超时约束；JSON/SSE `usage` 逐字段保持不变。`npm test` 98 pass / 0 fail；`npm run check` 48 通过 / 0 失败。真机目录与宿主未复测（未验证）。

## 2. 国际版真机探测（2026-12-17）

- 本轮规则禁止重启网关、执行 `magpie plugin off/on` 与发真实请求；此处引用主会话另路记录：reload 后 `qwenwork-intl/deepseek-flash` 最小探测 HTTP 200，宿主回声 model 为 `qwenwork-intl/deepseek-flash`（`E:\Claude\.code\rounds\plugin-polish-20261217\post-reload-probes.jsonl` 第 4 条、`REPORT.md` §4，非本代理本轮所发）。
- MaaS 真实响应 `model` 字段、SSE 帧形态、401/403 重签真机路径、402/404/429/5xx 真机返回：**未验证**，当前仅有 mock 证据。

## 3. 安装链接（历史：2026-11-21）

- HTTP 200，无重定向；自定义下载文件名不改变文件内容。
- 文件大小：422,465,936 B。
- SHA256：`55f98707afcefe4ebea2b86a8061de968bbccc55534066dee64af58baa943453`。
- Authenticode Valid，主体 `DingTalk Technology Co., Ltd.`；内层 `QwenWorkCN.exe` 签名一致。
- 插件运行不依赖该安装包，也不启动桌面客户端。

## 4. 固定渠道与设备授权（历史：2026-11-21；2026-12-24 起默认改为官网直发哨兵 `website`）

```text
（历史基线渠道）
GET /attribution/query?attribution_id=xingdoukejidownload162
→ 200，source_type=fixed
```

设备授权使用 `/users/sign-in → oauth_callback` 两段式流程。新登录不再展示渠道输入；2026-12-24 起默认值为官网直发哨兵 `website`（不挂任何推广渠道），`withAttribution` 遇到哨兵原样返回登录 URL、不追加 UTM 参数，传入其它渠道或环境变量也不会覆盖。此前临时用过的 `zey0829` 经实查归因服务为未登记（HTTP 200，`utm_source:"unknown"`，无追踪参数），已弃用；原基线渠道 `xingdoukejidownload162` 同样停用。本地 `parseAttribution("website")` 回空归因、`withAttribution` 原样返回、普通渠道名仍拼 affiliate 三元组的断言已由离线测试覆盖。

2026-12-24 吸收 Johorion 0.6.0–0.6.2 后（离线，mock）：
- 国内版客户端版本 `2.4.4 / 2.4.4-26120201`、国际版 `2.1.0 / 2.1.0-26120204` 分站上报；`qwenworkClientHeaders(site)` 与 `cosyHeaders` 带站点 UA 与 `X-QwenWork-App-Mode: standard`；`fetchUsage` / `campaignCall` / `dedicatedProbe` 不再发 `Qoder` UA。
- 国内 / 国际共用 `pacedFetch`（`src/paced-fetch.mjs` + `src/pacing.mjs`）：同账号串行 + 300ms 最小间隔 + 0–200ms 抖动；429/503 冷却并按 `Retry-After` 短路；`balance_insufficient` 等额度错原样透传不冷却。
- 国际版 `gpt-6.1-sol` 显示名直接为 `gpt-6.1-sol`（`DISPLAY_OVERRIDES`）。
- 账号复用 `configDirOf` 按候选目录探测 `plugin-auth.json`（`MAGPIE_CONFIG_DIR` → `MAGPIE_HOME` → `~/.config/magpie` → `/config/magpie` → XDG → APPDATA → LOCALAPPDATA）。
- 全程未重启宿主、未执行 `magpie plugin off/on`、未发真实上游请求（真机复测另见本轮主会话记录）；`node --test` 111 pass / 0 fail，`node scripts/check.mjs` 通过 / 0 失败。

## 5. 三个国内账号套餐与积分（历史：2026-11-21）

三个独立账号均通过官方 `account-context` 与 `wallets` 回读，HTTP 均为 200：

| 账号 | 最终套餐 | 月度积分 | 当前总余额 | 下一次刷新 |
|---|---|---:|---:|---|
| 掩码账号 A | `qwen-office-basic` / 个人基础版 | 500 | 历史记录已脱敏 | 2026-12-20 21:08:07（UTC+8） |
| 掩码账号 B | `qwen-office-basic` / 个人基础版 | 500 | 历史记录已脱敏 | 2026-12-21 01:42:33（UTC+8） |
| 掩码账号 C | `qwen-office-basic` / 个人基础版 | 500 | 历史记录已脱敏 | 2026-12-21 01:42:45（UTC+8） |

`qwenwork#d2ur33` 与 `qwenwork-affiliate` 是同一个账号，不计为第四个独立账号。

## 6. 自动签到与身份切换（历史：2026-11-21）

```text
读取 account-context
→ 已是 qwen-office-basic：跳过

claim → ensure
→ should_redirect=true
→ POST /api/v1/adapter/auth/switch {"target":"c"}
→ materials + SHA256
→ session / turn 上报
→ claim
```

- 真实回放 session / turn 均 HTTP 200。
- 官方 claim 先返回 `202 processing`，随后 `200 succeeded`。
- 全程未调用模型，未消耗模型 tokens。
- 三个账号再次签到：第一次只读一次套餐，第二次命中账号缓存且零额外网络请求。
- processing 通过 `until` 交宿主复查；插件不创建额外定时器。
- 2026-12-17 起自动签到默认关闭，需在插件选项打开 `auto_checkin`。

## 7. 已有账号复用（历史：2026-11-21）

- 只读取本机 Magpie `plugin:qwenwork` 的登录索引和凭据。
- 已在 `qwenwork-affiliate` 中存在的 UID 不再显示复用入口。
- 复用 authorize 立即返回 `opened=true` 的 flow，callback 返回原 OAuth / device 字段，固定渠道重新写入，聊天 refresh token 不变。
- `accountId` 使用掩码昵称，UID 仍只作身份键。
- 复用过程不发网络请求；点击时重新读取最新凭据，添加后由现有自动签到完成会员领取。
- 续期优先采用同一 UID 的最新有效凭据；旋转旧链后同步相关 QwenWork 记录，独立新链不覆盖。

## 8. 国际版与上游许可（历史：2026-11-21，2026-12-17 复核）

- PR #1 原始改动为 4 个文件、40 行新增；审查后保留设备包装字段和独立具名导出，补齐发布文档及许可证署名。
- 国际 Provider 为 `qwenwork-intl`，显示名“千问办公国际版 QwenWork Intl”；不接国内固定渠道、已有账号复用或桌面会员活动。
- 有效 PKCE 参数实测 `gateway.qwenwork.ai/device/selectAccounts` 返回 302，Location 为 `qwenwork.ai/oauth2/auth`；待授权 poll 返回 404 `{}`。
- 2026-11-21 本机当时没有国际版账号，未独立复验登录后的模型目录和聊天；2026-12-17 另路做了一次 `qwenwork-intl/deepseek-flash` 最小 200 探测（见 §2），仍不足以覆盖真实错误分类与流式帧；该旧 id 现为请求别名，新公开 id 为 `qwenwork-intl/deepseek-v4.1-flash-1017`。
- 协议上游为 `magpie-community/plugins/packages/qoder@0.2.71`（MIT），再往上为 `ufec/CLIProxyAPI`（MIT）。
- `LICENSE` 已改为实际署名 `MYCF711 and contributors`；`NOTICE.md` 保留 Gyl1219 / PR #1 和上游署名，并随附两份完整 MIT 许可。
- Free 账号的 700 积分来自官方 500 注册奖励与 200 每日登录奖励；`quota.remaining` 是真实任务额度，不是装饰字段。
- 三个模型目录均返回 `price_factor=0`，但相同代码题实测扣费：Pro `0.0205`、Standard `0.0051`、Flagship `0.0522`。0.4.4 起国际版不再显示“免费”，未知倍率以 rate 0 留空，不套企业 BYOK 的 1X / 2X / 3X。

## 9. 回滚

```bash
magpie plugin rm magpie-qwenwork-affiliate
```

只移除本插件及其账号，不删除原 `qwenwork` 渠道，不修改全局代理。迁移前备份：`research/account-migration-backup-2026-11-20T17-30-53-327Z/`。
