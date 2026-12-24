# 更新记录

## 0.6.2-local.2 — 2026-12-24

推广归因默认改回官网直发哨兵，不挂任何渠道。

改了什么：
- `index.mjs`：`DEFAULT_ATTRIBUTION_ID` 由临时自拟渠道改回官网直发哨兵 `website`。`src/growth.mjs` 把 `website` 当哨兵：`parseAttribution("website")` 回空归因（`attributionId:""`、`source:"none"`），`withAttribution` 原样返回登录 URL，不拼 `/users/sign-in` 外层、不带 `utm_source` / `utm_medium` / `utm_campaign`。
- `src/growth.mjs`：仅改注释（去掉具体渠道号例子）；哨兵语义与普通渠道分支未变。
- 测试：`tests/intl-gate.test.mjs` 归因用例改为断言默认值为 `website`、哨兵不追加 UTM、普通渠道名仍拼 affiliate 三元组（回归守卫）。
- 文档：`README.md` / `docs/protocol.md` / `docs/verification.md` 同步；2026-12-24 实测归因服务对 `zey0829` 返回 HTTP 200 但 `utm_source:"unknown"`、`tracking_params:{}`（未登记、无官方渠道奖励），该自拟渠道已弃用。
- 版本 `0.6.2-local.1` → `0.6.2-local.2`（`package.json` / `MAINTENANCE.md` / README 徽章）。

怎么验证：
- `node --test`：111 pass / 0 fail。
- `node scripts/check.mjs`、`check-error-codes.mjs`、`check-ua.mjs`、`privacy-scan.mjs` 全过。

未验证：
- 未发真实登录请求验证哨兵模式下官方页面表现（只读实测与离线断言已覆盖）。

## 0.6.2-local.1 — 2026-12-24

对照 Johorion/magpie-qwenwork-affiliate 0.6.0–0.6.2（同名包上游）按主题吸收；本地既有打磨全部保留。

改了什么：
- `src/vendor/qoder.mjs`：`QWENWORK_APP` 兜底改 2.4.4；国内站点 `app` 2.4.4-26120201、国际版 `app` 2.1.0-26120204；`qwenworkClientHeaders(site)` 按站点报版本并补 `X-QwenWork-App-Mode: standard`；`cosyHeaders` / `chatHeaders` / `fetchUsage` / `campaignCall` / `dedicatedProbe` 统一带官方客户端 UA（不再出现 `Qoder`）。
- `src/intl-maas.mjs`：国际版客户端常量 2.1.0/2.1.0-26120204，MaaS 头补 `X-Agent-Skills: qwenwork-router`；新增 `DISPLAY_OVERRIDES`，`gpt-6.1-sol` 显示名写回 `gpt-6.1-sol`。
- 新增 `src/pacing.mjs`、`src/paced-fetch.mjs`（与上游 0.6.2 同文件）：同账号串行 + 300ms 间隔 + 0–200ms 抖动；429/503 按 `Retry-After` 冷却短路；额度类错误（`balance_insufficient` 等）原样透传不冷却；流式响应原样返回。
- `index.mjs`：国内版 `auth.loader` 套 `pacedFetch`（label `qwenwork`）；国际版 loader 路由改为 `routeFetch` 后套 `pacedFetch`（label `qwenwork-intl`），MaaS 与网关共用同一队列与冷却。
- `src/qwenwork-import.mjs`：`configDirOf` 按候选目录探测 `plugin-auth.json`（`MAGPIE_CONFIG_DIR` → `MAGPIE_HOME` → `~/.config/magpie` → `/config/magpie` → XDG → APPDATA → LOCALAPPDATA）。
- 推广归因渠道：`DEFAULT_ATTRIBUTION_ID` 由原基线 `xingdoukejidownload162` 改为临时自拟渠道（同一日内已在 0.6.2-local.2 撤销并改回 `website` 哨兵）；`docs/protocol.md` / `docs/verification.md` 历史记录保留并注明变更。
- 未吸收：上游 `src/referral.mjs`（新人礼入口 + 作者赠送 28 元文案）未并入本地。
- 测试：`intl-gate` 新增 `pacing` / `pacedFetch` / `configDirOf` / 归因渠道用例；`intl-maas` 与 `vendor-gateway` 更新版本号与 UA 断言并新增 `gpt-6.1-sol` 覆盖。测试数 103 → 111。

怎么验证：
- `node --test`：111 pass / 0 fail / exit 0。
- `node scripts/check.mjs`：通过 48 / 警告 0 / 失败 0，exit 0；`check-error-codes.mjs .` 0 失败；`check-ua.mjs .` 0 失败 0 警告；`privacy-scan.mjs` PASS。

未验证：
- 官方渠道号规范化/风控字段真机表现仅离线 mock；真机 3426 实发见本轮主会话记录。

## 本地打磨第六轮复核修复 — 2026-12-18

改了什么：
- `src/model-normalize.mjs`：`composeModelTag` 所有截断分支改为按 code point 处理，不再切出孤立代理（emoji 安全）；新增 `availabilityOf` 拆分可用/不可用条目；`isModelAvailable` 对 `plans` / `allowed_plans` 白名单在 plan 未知时也保守判不可用（与 `required_plan` 一致）。
- `src/intl-maas.mjs`：`parseChatModes` 额外输出 `availableKeys` / `disabledKeys` / `fallback`，缓存快照保存这些字段；目录过滤为空回退显示完整目录时仍保留显式禁用/不可用 key 集合。
- `index.mjs`：记录账号可用性快照；loader 在目录过滤为空回退时对已知显式禁用 key 返回本地 400（`model_not_found`），不送 MaaS 也不回落网关；非流式 `rewriteServedModelResponse` 传入 `firstByteTimeoutMs` / `idleTimeoutMs` 并受超时约束。
- `src/intl-echo.mjs`：非流式 JSON 响应体读取与缺 `content-type` 的 200 嗅探都受首包/空闲超时约束。
- 测试：`intl-maas` 新增 emoji code point 截断、`plans` / `allowed_plans` 未知 plan、回退禁用元数据用例；`intl-echo` 新增非流式 JSON body 挂起超时与 JSON/SSE `usage` 逐字段保持不变用例；`intl-loader` 新增非流式缺 `content-type` 嗅探超时、整链路 `usage` 保持不变、回退时显式禁用 key 本地 400 用例。测试数 92 → 98。

怎么验证：
- `npm test`（`node scripts/test-guard.mjs`）：98 pass / 0 fail / exit 0。
- `npm run check`（`node scripts/check.mjs`）：48 通过 / 0 警告 / 0 失败，exit 0。

未验证：
- 未重启宿主、未执行 `magpie plugin off/on`、未联网请求真实账号接口；回退禁用 key 的本地 400 与真实账号目录可用性字段仍是离线 mock 推定，未实测。

## 本地打磨第五轮复核修复 — 2026-12-18

改了什么：
- `index.mjs`：`provider.models` 实时 `chat-modes` 合并读取并合并已有 `provider.models[id].tag`（以及网关目录/旧配置 tag 与目录 `tag`），不再只写 `modeTag`；网关目录失败落入 fallback 且 base 已有同 id 时不再 `continue` 跳过，刷新 `limit.context` / `limit.output` / `tag` 并保留原模型其它字段。`provider.models` 成功拿到目录（含空目录）后总是记录账号快照；`knownKeysFor` 区分无快照（返回 `null`，放行首次请求）与目录成功但无 MaaS key（空 Set，拦截陈旧/禁用 key）。
- `src/vendor/qoder.mjs`：`config` 钩子把 `qwenwork-intl` 旧持久化 key `deepseek-flash` 迁到公开 id `deepseek-v4.1-flash-1017`，使用公开显示名并写入 `apiId` / 更新 `api.id`；同时按归一规则刷新旧条目的 `limit` / `tag`。
- `src/model-normalize.mjs` / `src/intl-maas.mjs`：未知上下文（0 / 缺失）省略 `limit.context`，不写 0；静态已知真实值照常保留并写 K tag（如 131072 → `131K`）。可用性检查新增 `presentation.visible === false`、`is_visible` / `isVisible`、`hasAccess` / `hasPermission`，布尔值字符串与字段名大小写稳健；`required_plan` 拿不到 plan 时保守判不可用；`planNameOf` 支持 plan 对象取 `name`，`parseChatModes` 与账号套餐都使用它，缓存透传解析出的 plan。`isMaasChatModel` 对 `Set` / 数组做成员校验（空集合会拦截），`null` / `undefined` 才放行。
- `src/intl-echo.mjs`：缺 `content-type` 的 200 嗅探读取改为受 `firstByteTimeoutMs` / `idleTimeoutMs` 约束的分块读取，超时抛 `TimeoutError`（不无限等待 `clone().text()`，取消不阻塞）；嗅探改写后补正确 `content-type`（`application/json` 或 `text/event-stream`），已有 JSON/SSE 改写响应也校正 content-type。
- `.github/workflows/release.yml`：参照同级 `magpie-officeace` / `magpie-workbuddy` 并适配本包与 `scripts/check.mjs`：tag/版本/祖先校验、`scripts/check.mjs`、有 `tests/` 才跑 `npm test`（`tests/` 被 `.gitignore` 有意忽略时明确跳过并打印原因）、`npm pack --dry-run`、CHANGELOG 抽 Release 正文、`NPM_TOKEN` 门禁与 `npm view` 版本已存在跳过守卫。
- 测试：`intl-maas` 更新未知上下文 / 空集合 / `required_plan` 断言并新增 131072→`131K`、静态未知上下文、可用性字段、plan 对象用例；`intl-echo` 新增缺 content-type 嗅探超时与 content-type 断言；`intl-loader` 新增 tag 合并（实时目录与 fallback）、持久化 key 迁移、空目录快照拦截、缺 content-type 超时用例；`checkin` 同步未知上下文省略断言。测试数 86 → 92。
- 文档：`README.md`、`docs/protocol.md`、`docs/verification.md`、CHANGELOG 同步未知上下文、静态已知值、可用性字段、嗅探超时与 `release.yml` 状态。

怎么验证：
- `npm test`（`node scripts/test-guard.mjs`）：92 pass / 0 fail / exit 0。
- `npm run check`（`node scripts/check.mjs`）：48 通过 / 0 警告 / 0 失败，exit 0。
- `node scripts/check-error-codes.mjs .`：扫描 44 文件，失败 0，exit 0；`node scripts/check-ua.mjs .`：失败 0，exit 0；`node scripts/privacy-scan.mjs`：PASS 0 处。

未验证：
- 未重启宿主、未执行 `magpie plugin off/on`、未联网请求真实账号接口；真实账号的 `presentation` / `required_plan` / `hasAccess` 等字段与真实网关目录 `tag` 仍是离线 mock 推定，未实测。
- CI 的 `release.yml` 未在 GitHub 实跑；本机只验证 `scripts/check.mjs` 静态断言与 YAML 文本。

## 本地打磨第五轮（上下文/tag 归一、账号可用性过滤、回显补强）— 2026-12-18

改了什么：
- 新增 `src/model-normalize.mjs`：`limit.context` / 模型 tag / `limit.output` / 账号可用性 / 显示名统一归一。真实上下文 >= 1,000,000 写 `1,000,000`（前端 `ctxShort` 显示 `1M`，不写 1,048,576 变 `1.0M`）；< 1,000,000 保留真实值并写 `Math.round(context/1000)+"K"` tag（如 `900K`、`500K`）；已有非上下文 tag 合并为 `500K · 原tag`（≤16 字），满 1M 清上下文 tag 但保留原 tag；输出上限只在 `max_output_tokens` / `max_tokens` 有正值时写 `limit.output`。
- `src/vendor/qoder.mjs`：`runtimeModel` / `configModel` 应用上述归一；`modelInfo` 读取 `context_length` / `max_output_tokens` / `tag`；`modelInfos` 对 `listAllModels` 目录也按 `enable` / `visible` / `available` / `allowed` / `disabled` / `status` 等过滤，过滤结果为空才回退完整目录；`config` 钩子刷新旧 `was.models` 的 `limit.context` / `tag` / 显示名；`provider.models` 透传 output / tag；`_internal` 导出 `configModel` / `modelInfos`。
- `src/intl-maas.mjs`：`modeContext` 改为 `context_config` / `available_context_windows` 最大窗口优先，`max_input_tokens` 最后回落；新增 `modeOutput` / `modeTag` / `availableModes`；`parseChatModes` 做可用性过滤与空结果回退，支持 payload / 参数套餐字段；`createChatModesCache` 透传 `plan`。
- `index.mjs`：`provider.models` 合并 chat-modes 前再做可用性过滤并透传 `output` / `tag`；`aliasesFor` 读取 last-good 缓存并补充静态显示名；`loader` 用最近账号目录的 MaaS key 集合调用 `isMaasChatModel(model, knownKeys)`，陈旧/禁用 key 直接 404 `model_not_found`；网关回落分支使用当前账号 key 的别名表并对所有响应做回显归一。
- `src/intl-model-ids.mjs` / `src/intl-echo.mjs`：映射模型增加静态等价显示名（如 `DeepSeek-V4.1-Flash`）与 `publicAliasesOf`；`echoModelFor` 支持忽略大小写/标点的等价归一与 QwenWork 逻辑档别名；`rewriteServedModelResponse` 对缺 `content-type` 的 200 响应先 clone 嗅探 JSON/SSE 再改写（非 JSON/SSE 原样返回）。
- 显示名：`qwork-advanced` / `qwork-auto` / `qwork-ultimate` 与国内 `flash` / `pro` / `qwen3.8-max-preview` 的显示名改为字母数字串包含公开 id（`Pro · qwork-advanced`、`Standard｜Qwen3.8-Flash · qwork-auto`、`Flagship · qwork-ultimate`、`标准 · Flash`、`高级 · Pro`、`Qwen3.8-Max Preview`），同 provider 不重名。
- `package.json`：`files` 加入 `assets`，README 顶部 logo 路径 `assets/icon.png` 随包发布。
- 测试：`intl-maas` 更新 `modeContext` 断言并新增归一/可用性/显示名测试；`intl-echo` 新增无快照静态别名与缺 content-type 测试；`intl-loader` 新增上下文/tag/output、可用性过滤与回退、陈旧 key 404、首次请求回显、网关回落 `qwork-*` 回显测试；`checkin` 新增国内 `config` 刷新测试。测试数 74 → 86。
- 文档：README、`docs/protocol.md` §7/§8、`docs/verification.md`、CHANGELOG 同步 13 条目录、上下文/tag、可用性过滤与回显规则。

怎么验证：
- `npm test`（`node scripts/test-guard.mjs`）：86 pass / 0 fail / exit 0。
- `node scripts/check-error-codes.mjs .`：扫描 44 文件，失败 0。
- `node scripts/check-ua.mjs .`：失败 0 / 警告 0。

未验证：
- 未重启宿主、未执行 `magpie plugin off/on`、未发真实请求；真机目录 13 条的 `limit.context` / tag 与真实账号可用性字段未实测，仅有离线 mock 与只读缓存对照。

## 本地打磨第四轮（回显归一修复）— 2026-12-17

**宿主按 `api.id` 请求时，响应 JSON/SSE 的 model 归一为公开 id**

根因：magpie 把模型记录的 `api.id`（上游真实 id，如 `deepseek-flash`）作为 loader `body.model` 传入；`index.mjs` 直接把它当 `requestedModel` 交给 `rewriteServedModelResponse`，于是上游回声被改写回 `deepseek-flash`，对外模型名没有归一到公开 id `deepseek-v4.1-flash-1017`（出站请求本来就用上游 key，只有响应/SSE/`usage.jsonl` 的 served 值错）。

改了什么：
- `src/intl-model-ids.mjs`：新增 `requestedModelIdFor(model)`，把公开 id / 旧别名 / 上游 `api.id` 统一归一为公开 id，保留 `qwenwork-intl/` 前缀，未映射模型原样返回。
- `index.mjs`：MaaS 路径 `requestedModel = requestedModelIdFor(model)`，非流式与 SSE 的 `rewriteServedModelResponse` 都用它；出站 `body.model` 仍为上游 key。`aliasesFor` 按归一后的公开 id 构建等价别名（等价 id 组、显示名、目录显示名、兜底显示名）；`withIntlPublicModelIds` 复用 `requestedModelIdFor`。
- `index.mjs`：网关回落分支先把公开/旧 id 映射回上游 key 再转发；已映射模型的 200 JSON/SSE 同样做回显归一；未映射的 `qwork-*` 保持原路径。
- 测试：`intl-echo.test.mjs` 补 `requestedModelIdFor` 与 api.id→公开 id 的 JSON/SSE 回显、真实换模型透传；`intl-loader.test.mjs` 补 api.id `deepseek-flash` 请求（JSON + SSE + 目录显示名回声 + 上游请求体断言）与公开 id 请求覆盖，旧别名断言改为公开 id；测试数 71 → 74。
- 文档：README 模型表/回显说明/已知限制、`docs/protocol.md` §8、`docs/verification.md`、NOTICE 同步公开 id 与回显归一约定。

怎么验证：
- `npm test`（`node scripts/test-guard.mjs`）：74 pass / 0 fail / exit 0。
- 改动文件 `node --check` 全通过；`node scripts/check-error-codes.mjs .`、`node scripts/check-ua.mjs .` 失败 0。

未验证：
- 未重启网关、未执行 `magpie plugin off/on`、未发真实请求；运行中的 3425 宿主 UI 与 `usage.jsonl` 的 served 值未实测。
- 网关回落分支对已映射模型的回显归一在当前单一映射下不可达（`deepseek-flash` 会先路由到 MaaS），仅代码审查覆盖。

## 本地打磨第三轮（模型公开 id 清理）— 2026-12-17

**qwenwork-intl 公开模型 id 对齐 marvis / bohr：`deepseek-flash` → `deepseek-v4.1-flash-1017`**

改了什么：
- 新增 `src/intl-model-ids.mjs`：`qwenwork-intl` 公开模型 id 映射。宿主模型表只列干净 slug `deepseek-v4.1-flash-1017`，显示名 `DeepSeek V4.1 Flash 1017`（显示名字母数字串包含模型 id 字母数字串，同供应商不重名）；上游 chat-modes / MaaS key 继续使用 `deepseek-flash`，模型记录保留 `apiId` 与 `api.id` 均为 `deepseek-flash`。
- `index.mjs`：`qwenwork-intl` 的 `provider.models` 按映射生成公开 id，不再列出旧 `deepseek-flash`；MaaS 请求体把新公开 id 与旧别名统一映射回 `deepseek-flash`；网关回落分支同样映射后转发；回显别名补充映射后的显示名。
- `src/intl-maas.mjs`：`isMaasChatModel` 先把新公开 id / 旧别名解析为上游 key 再判定是否走 MaaS（支持 `knownKeys`）。
- `src/intl-echo.mjs`：`echoModelFor` / `buildEchoAliases` 按等价 id 组匹配，新公开 id 请求收到 `deepseek-flash` 或目录显示名回声时回写请求 id；旧别名请求仍回写请求的旧 id；未知上游模型原样透传。
- `src/vendor/qoder.mjs`：`runtimeModel` 支持 `apiId`（上游真实 id 写入 `api.id` 与 `apiId`）；网关 `ask` 查目录前把新/旧公开 id 映射回上游 key，回显继续走共享规则。
- 测试：更新 `intl-loader` / `intl-maas` / `intl-echo` / `vendor-gateway` / `static`，覆盖新公开 id 目录、旧别名请求、上游请求体映射、回显/SSE、显示名规则与网关回落映射；测试数 68 → 71。
- 文档：README 模型表、`docs/protocol.md` §8、`docs/verification.md`、`NOTICE.md` 同步公开 id 与 `apiId` / 别名约定。

怎么验证：
- `npm test`（`node scripts/test-guard.mjs`）：71 pass / 0 fail / exit 0。
- 改动文件 `node --check` 全通过；`node scripts/check-error-codes.mjs .`、`node scripts/check-ua.mjs .` 失败 0。

未验证：
- 本轮规则禁止重启网关、执行 `magpie plugin off/on` 与发真实请求；新公开 id 在运行中的 3425 宿主 UI 与真机请求未验证，旧 id 别名行为仅有离线测试覆盖。

## 本地打磨第二轮 — 2026-12-17

**测试套件与 MaaS 错误/回显/缓存/韧性补齐（对标 marvis / bohr 工程档）**

改了什么：
- 测试：新增 `tests/` 8 个文件与 `scripts/test-guard.mjs`，`npm test` 改为先守卫（tests/ 缺失或 0 条用例直接 exit 1）再跑 `node --test`；覆盖 MaaS 401 重签、mint 错误映射、错误分类、回显/SSE、chat-modes 缓存/last-good、兜底模型表、UA/body 解析、签到默认关闭/串行/验证码、网关 `failure()`。
- 新增 `src/intl-errors.mjs`：MaaS 聊天/mint 与网关共用错误分类。401 → 401 `session_expired` + `X-Magpie-Sign-In: expired`；403 仅在明确登录失效码/文本或无错误 code 时才当登录失效，带 code 的风控/内容/权限返回 403 且不清凭据；402/`balance_insufficient` → 429 `rate_limited` 额度中文提示；404 → `model_not_found`；429 保留 `Retry-After`；5xx → `upstream_unavailable` / `upstream_timeout`。
- 新增 `src/redact.mjs`：错误文案与上游截断文本统一脱敏（Bearer、Authorization、Cookie、JWT、access/refresh token、sk-/key-/cpa_/cpk_ 等）。
- 新增 `src/intl-echo.mjs`：MaaS 与网关 `qwork-*` 统一回显规则——只把等价回声/目录显示名回写请求的 magpie id，未知值透传；SSE 逐行缓冲保留 LF/CRLF/空行，缺 `[DONE]` 补齐，`reasoning_content`/`reasoning` 双写，支持首包/空闲超时错误帧。
- `src/intl-maas.mjs`：chat-modes 容错 `schema_version`、按 key 去重、TTL 缓存 + single-flight + last-good（失败不缓存）；mint 单飞、尊重 `ttl_ms`、缺 `expires_at_ms` 取保守最多 10 分钟；思考档位读取真实字段，不再凭空造 `medium`。
- 新增 `src/request-gate.mjs`：每账号/全局并发上限、最小间隔节流、429/403 冷却与上限；MaaS 聊天非流/首包默认 120 秒、SSE 空闲 300 秒，超时映射 504/错误帧。
- 国内 `qwenwork-affiliate`：新增 `auto_checkin` 插件选项（默认关闭，调用点实时读），关闭时 `auth.checkin` 返回 `inactive` 且不发请求；多账号签到串行 + 随机抖动；验证码/滑块如实返回 `outcome: "captcha"`，不代解；首次 claim 的 5xx/网络不误报 `ineligible`；claimed 缓存加时窗；错误文本脱敏。
- 网关 `src/vendor/qoder.mjs`：`failure()` 补语义 code、中文提示、脱敏与 Retry-After；403 不再一律当登录失效；`answer()` 使用共享回显规则并双写 reasoning；SSE 错误帧带 `type/code/status`。
- 文档：README 增加模型表、插件选项/环境变量、已知限制、测试现状；`docs/verification.md` 去掉历史假测试数字并按 2026-12-17 实测重写；`docs/protocol.md` §7 标注已被 §8 MaaS 取代；NOTICE 补本地模块说明。

怎么验证：
- `npm test`（`node scripts/test-guard.mjs`）：68 pass / 0 fail / exit 0。
- 改动文件 `node --check` 全通过；`node scripts/check-error-codes.mjs .` 失败 0；`node scripts/check-ua.mjs .` 失败 0 / 警告 0；`node scripts/check.mjs` 46 通过 / 1 既有失败（缺 `.github/release.yml`）；空目录喂给 `scripts/test-guard.mjs` 返回 exit 1。

未验证：
- 未重启网关、未执行 `plugin off/on`、未发真实请求（本轮规则禁止）；MaaS 真机 402/403/404/429/5xx、SSE 帧形态、超时与冷却仅 mock 覆盖。
- 客户端版本仍为 1.2.1，未升级 2.7.1；28 个不可达 `src/` 模块未删除。

## 0.5.1 — 2026-11-21

**MaaS 请求显式带客户端 UA**

官方：客户端所有请求带 `qoderwork/<version>`；WAF 对没有 UA 或脚本默认 UA（`python-urllib` 等）回 200 + HTML 挑战页，body 不是 JSON。
我们：签发、目录、聊天三处都显式带同一个客户端 UA，不再依赖宿主 `fetch` 的默认值。
为什么更好：换宿主实现或换运行时都不会退化成 HTML 页；与仓库既有的 UA 规矩（`check-ua.mjs`）一致，零额外成本。

- 新增 `maasUserAgent()`，`maasClientHeaders()` 与聊天请求统一使用
- 新增 1 条回归测试：每个打 MaaS 的请求都带客户端 UA

## 0.5.0 — 2026-11-21

**国际版放出 9 个被聚合掉的真实模型（逆向桌面客户端）**

官方：网关只认 `qwork-advanted/auto/ultimate` 三个逻辑档，客户端却在 `chat-modes` 里列 11 个真实模型；把那些 key 直发网关一律 400 `model_not_found`。
我们：照客户端的两套执行策略分开走 —— `harness=qoder-cli` 的仍走网关，`harness=oc` 的先用 `POST /api/desktop-sessions` 换 2 小时 MaaS 凭据，再拿响应里的 `base_url` + `access_token` 调 `/v1/chat/completions`。
为什么更好：模型从 3 个变成 12 个，`DeepSeek-V4.1-Flash`、`GLM-5.3`、`Kimi-K3.1-Pro` 等直接可选；没有新增任何弹窗或额外操作。

- 新增 `src/intl-maas.mjs`：签发、按账号缓存（提前 10 分钟续期）、目录读取、模型元数据
- `index.mjs`：国际版 `provider.models` 合并 oc 模型；`auth.loader` 按模型键改写请求到 MaaS，`qwork-*` 与其它请求原样走网关
- 换凭据失败自动回退原通道，不阻塞登录与聊天
- 新增 7 条单测（签发校验、缓存续期、目录过滤、harness 判定、元数据、路由判定）

## 0.4.8 — 2026-11-21

**把签到结果提示统一成人话**

- 未登录：「未登录，无法检查会员福利」，不再出现“首次桌面会员任务”这类内部叫法
- 已开通：「已开通个人基础版，本次跳过重复领取」
- 不符合资格：「此前已在桌面端发起过任务或已领过本活动会员，每账号仅限一次」
- 待确认：「官方案例已提交，官方尚未确认；稍后自动复查，暂不记为已领取」
- 成功 / 处理中：`已发放：个人基础版 1 个月`、`官方处理中：…，稍后自动复查`，套餐名用中文而不是 `basic`
- 出错：「签到未完成：<原因>」，不再一律写成“失败”

## 0.4.7 — 2026-11-21

**把“不符合活动资格”的原因说清楚**

- 官方规则：此前在桌面端发起过任务（含已领过本活动会员）的账号不可再参与，一次性活动
- 之前只显示“当前账号不符合本次首次桌面活动资格”，容易让使用者以为插件坏了
- 现在明确提示“此前已激活或已领取过，无法重复领取”，并保留 `ineligible` 结论不冒充失败

## 0.4.6 — 2026-11-21

**活动接口改用与聊天相同的客户端身份（风控一致性）**

- 之前活动请求自造了一套身份：UA `QwenWork/2.1.0`、写死 build、平台/架构写死 win32/x64、且没有 `X-Request-Id`
- 现在直接复用 vendor 的 `qwenworkClientHeaders`：UA `qoderwork/<版本>`、每次请求独立 `X-Request-Id`、平台/架构取真实运行环境
- 同一账号在网关眼里不再同时出现两种客户端；只额外补 `Accept`、`Authorization` 与活动接口需要的 `X-QwenWork-App-Mode`
- 新增回归锁：活动头与聊天头逐字段一致，且 `X-Request-Id` 每次不同

## 0.4.5 — 2026-11-21

**修复新账号签到时官方案例包 302**

- 官方案例包下载改为手动跟随 302：宿主 fetch 不跟随重定向时，之前会直接报“官方案例包 HTTP 302”
- 跳转到 OSS 等其它源时去掉 Authorization，只让 OSS 用自己的短签名验权
- 案例地址签名只有 60 秒有效，失败后重新读取 materials 拿新签名重试一次
- 明确重定向上限 3 跳、无可用 Location 时报可读错误
- 新增 302 跟随与跨源去 Authorization 的回归测试

## 0.4.4 — 2026-11-21

**修正国际版积分与“免费”标签语义**

- 国际版三个模型不再因 `price_factor=0` 全部显示绿色“免费”，避免 Free-first 路由把付费积分任务当免费任务派发
- `qwenwork-intl` 新增 `catalogPriceUnknown`：free 固定为 false，rate / rateWas 以 0 表示倍率未知，不猜 1X / 2X / 3X
- 国内版、Qoder 的免费判定与倍率显示保持不变
- 实测 Free 账号 700 积分来自 500 注册奖励与 200 每日登录奖励；同一代码题 Pro / Standard / Flagship 均有积分扣减
- 新增国际定价边界回归测试；公开仓库仍不包含测试或 CI

## 0.4.3 — 2026-11-21

**新增 QwenWork 国际版并补齐上游许可署名**

- 合并并整理 Gyl1219 的 PR #1：新增 `qwenwork-intl`，显示名“千问办公国际版 QwenWork Intl”
- 国际设备流使用独立 `deviceWeb / deviceClientId / deviceRedirect`，国内站点默认值保持不变
- 国际版不接国内固定渠道、账号复用或桌面会员活动，两个具名导出各自维护登录态
- 修正 LICENSE 实际署名为 `MYCF711 and contributors`，NOTICE 保留 PR 贡献者与上游来源
- 随附 `magpie-community/plugins` 和 CLIProxyAPI 的完整 MIT 许可文本
- 新增多 Provider、国际设备流、CN 默认值与许可证回归测试；公开仓库仍不含测试或 CI

## 0.4.2 — 2026-11-21

**恢复正常插件显示名**

- 显示名统一为“千问办公 QwenWork”
- 免费领个人基础版与500月度积分仅保留在 README 功能说明，不再塞进插件名称
- 同步供应商入口、注册信息、包元数据和交接文档

## 0.4.1 — 2026-11-21

**复用凭据新鲜度与旋转续期协调**

- 点击复用时重新读取原 provider 最新凭据，不使用发现账号时的旧快照
- 原凭据被移除或 UID 变化时返回 failed，不回退旧 Token
- 目标账号续期前优先采用同一 UID 的最新有效凭据
- 旋转 refresh token 后同步同一旧链上的 QwenWork 记录；独立刷新过的新链不被覆盖
- 新增最新凭据、失效回退与续期同步回归测试

## 0.4.0 — 2026-11-21

**精简账号入口，支持复用已有 QwenWork 登录**

- 显示名改为“千问办公免费领基础会员+500积分 QwenWork Free Basic”
- 移除全部插件选项、第三方收益平台登录、卡片、查询模块和奖励命令
- 渠道固定为所有者渠道，登录页不再要求填写渠道、短信验证码或额外 Token
- 新增本机已有 `qwenwork` 账号发现与 UID 去重，复用凭据时不重新打开浏览器
- 复用账号后由 Magpie 自动签到或每账号“立即签到”自动完成基础版领取
- 复用时写入掩码 `accountId`，避免卡片显示整段内部账号 ID
- 公开仓库只保留插件本体，不包含测试、CI 或本机凭据

## 0.3.1 — 2026-11-21

- `auth.checkin` 支持每日自动签到和每账号立即签到
- 基础版已开通时只读套餐并跳过，不重复 claim / ensure / replay
- `should_redirect=true` 时自动切换个人身份，processing 由宿主按 until 复查
- `****8051`、`****0632` 均已开通个人基础版并获得 500 月度积分

## 0.3.0 — 2026-11-20

- 默认活动改为官方案例校验与回放，不再要求模型 qualification probe
- 官方案例包 SHA256 变化时停止，不提交旧证据
- 真实回放 session / turn 均 HTTP 200，claim 最终返回 succeeded
- 首个账号回读个人基础版，领取过程未消耗模型 tokens

## 0.2.0 — 2026-11-20

- 接入首次桌面活动资格、任务状态和领取接口
- 修正活动请求 Content-Type 与失败限频
- 旧 SSE 内层 402 改按额度错误处理，不误标登录失效

## 0.1.0 — 2026-11-20

- 从 `magpie-plugin-scaffold` `v0.3.14` 生成，九个钩子齐全
- 复用 `@magpie-community/opencode-qoder-auth@0.2.71` 的设备授权、模型和续期协议
- 按官方两段式 `/users/sign-in → oauth_callback` 保留固定渠道
- 核验安装包同源性与 DingTalk 有效签名，并使用官方应用图标
