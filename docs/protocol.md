# 协议还原与计算依据

采集日期：2026-11-20（Asia/Shanghai）。本文件只记录公开 HTTP 响应、官方文档和公开客户端 / 网站脚本的静态证据。服务端是否认可某个渠道、账号或订单，不能由本地脚本预先保证。

## 1. 下载链接

原始对象：

```text
https://assets.qwenwork.cn/release/latest/qwenworkcn-setup-x64.exe
```

用户链接额外携带：

```text
response-content-disposition=attachment;filename=qwenworkcn-xingdoukejiDownload162_setup-x64.exe
```

实测无重定向，HTTP 200；去掉该参数后 ETag、Content-Length、CRC64 相同。该参数是对象存储的响应头覆盖，只改变保存文件名，不改变二进制，也不是授权凭证。

| 项 | 值 |
|---|---|
| 大小 | 422,465,936 B |
| SHA256 | `55f98707afcefe4ebea2b86a8061de968bbccc55534066dee64af58baa943453` |
| 签名 | Authenticode Valid |
| 主体 | DingTalk Technology Co., Ltd. |
| 内层程序 | QwenWorkCN.exe，同一有效签名 |

## 2. 下载归因

> 2026-12-24 起插件默认渠道号改为官网直发哨兵 `website`（不挂任何推广渠道；哨兵只表示「无渠道」，不打进 affiliate 参数）。原基线渠道 `xingdoukejidownload162` 与临时自拟的 `zey0829` 均不再使用。下面的下载链接 / 实测记录是 2026-11-20 的协议原始证据，保留作历史。

公开官网下载脚本 `journey-GqgLqwes.js` 的 URL 构造函数：

```js
url.searchParams.set(
  "response-content-disposition",
  `attachment;filename=qwenworkcn-${attributionId}_setup-${arch}.exe`,
)
```

这证明文件名可以承载 `attributionId` 的文本，但不证明安装包会读取它。安装包静态分析没有找到该字符串或按自身文件名归因的逻辑。

`attribution_id` 与事件 UUID 是两种字段：

- `attribution_id`：`/^[a-zA-Z0-9_-]{1,64}$/`；
- `event_id` / landing event：8-4-4-4-12 UUID。

因此 `xingdoukejiDownload162` 符合网页输入的字符约束；桌面 Growth 还有更严格的规范化与校验：非 `ad...` 渠道须匹配 `^[a-z][a-z0-9-]{0,63}$`，分发渠道先转小写并把非法字符替换为下划线。本插件采用同样的 `normalizeDistributionChannel()`，得到 `xingdoukejidownload162`。

官方桌面客户端的非 `website` 渠道链路：

```text
updater.cfg buildChannel / installerChannel
  → resolveEffectiveDistChannel()
  → buildQoderWorkLoginUrl()
      /users/sign-in?biz_variant=qoderwork
        &utm_source=affiliate&utm_medium=<normalizedChannel>&utm_campaign=online
        &oauth_callback=<原 /device/selectAccounts?...>
  → 302 回设备授权
  → qwenwork-growth.dingtalk.com
```

设备申请 URL 有严格 query 白名单，直接加 `attribution_id` / UTM 会返回 `INVALID_DEVICE_FLOW`，所以必须保留上述外层入口。

2026-11-20 实测：

- 原大小写 `xingdoukejiDownload162` 查询 `/attribution/query` → HTTP 400 `INVALID_ARGUMENT`；
- 规范化 `xingdoukejidownload162` → HTTP 200：

```json
{
  "attribution_id": "xingdoukejidownload162",
  "source_type": "fixed",
  "utm_source": "xingdoukeji",
  "tracking_params": {
    "utm_source": "xingdoukeji",
    "utm_content": "download162"
  }
}
```

- 外层 `/users/sign-in` → HTTP 302，Location 为原 `/device/selectAccounts?...`。

本插件选择官方登录 URL 入口，不修改 `updater.cfg`，也不改写安装包。

当前插件渠道号：`DEFAULT_ATTRIBUTION_ID = "website"`（官网直发哨兵）。`parseAttribution("website")` 返回空归因 `{attributionId:"", originClientType:"pc", source:"none"}`，`withAttribution` 对哨兵原样返回登录 URL，不拼 `/users/sign-in` 外层、不带任何 UTM 参数；`normalizeDistributionChannel("website")` 回 `website`。2026-12-24 实测归因服务 `GET /attribution/query?attribution_id=zey0829` → HTTP 200 但 `utm_source:"unknown"`、`tracking_params:{}`（未登记，无官方渠道奖励）；`website` 作为哨兵不是可上报渠道，不参与 `/attribution/query` 查询。

## 3. 设备登录与真实任务

公开 QwenWork 协议：

| 用途 | 值 |
|---|---|
| Gateway | `https://gateway.qwenwork.cn` |
| Client ID | `e883ade2-e6e3-4d6d-adf7-f92ceff5fdcb` |
| Redirect URI | `qwenwork-cn://` |
| 授权页 | `/device/selectAccounts` |
| 轮询 | `/api/v1/deviceToken/poll` |
| 续期 | `/api/v1/deviceToken/refresh`，个人账号 `target: "c"` |
| 账号 / 会员 / 积分 | `/api/v1/adapter/user/account-context?include=user,plan,quota` |
| 钱包 | `/api/v1/adapter/user/wallets` |
| 对话 | `/algo/api/v2/service/pro/sse/agent_chat_generation` |

设备 token 同时就是聊天 token。插件通过同一协议发送用户真实对话；不会为了“激活”自动发送一条假任务。

## 4. Growth 事件

公开脚本中的上报地址：

```text
POST https://qwenwork-growth.dingtalk.com/attribution/report
```

事件族包括：

- `landing_visited`
- `download_started`
- `login_succeeded`
- `registration_succeeded`
- `conversation_started`
- `order_created`
- `payment_succeeded`

登录 / 注册事件的数据字段为 `{user_id}`；支付事件带订单、实付金额和币种。上报依赖官方页面 baxia 运行时生成的 `bx-ua` / `bx-umidtoken` / `bx_et`，插件不离线复算、不绕过。

公开脚本中未发现 `download_completed`；有效活跃由服务端统计，不能靠前端点灯伪造。

## 5. 可复现公开查询

```bash
curl -fsSL 'https://docs.qwenwork.cn/activity/desktop-activation-benefit'
curl -fsSL 'https://qwenwork.cn/pricing'
```

本插件的单元测试另外使用 mock 验证请求头、URL、业务 401、计算公式与缺字段语义，不需要真实账号。

## 6. QwenWork 2.1.0 活动与零模型回放

普通聊天主链路已改为 `POST https://gateway.qwenwork.cn/api/desktop-sessions` 签发 MaaS 凭据，再请求 `<base_url>/v1/chat/completions` 或 `/v1/messages`。该链路的 `balance_insufficient` 是额度/计费拒绝；插件的首次桌面活动不再依赖这条付费模型路径。

首次桌面活动是独立的 marketing 流程，生产 origin 是 **`https://qwenwork.cn`**。插件按最小消耗顺序执行：

```text
GET https://gateway.qwenwork.cn/api/v1/adapter/user/account-context?include=plan
→ qwen-office-basic 且已订阅：跳过，不再 claim / ensure / replay

POST /api/marketing/benefits/claim
→ 已 succeeded / processing：结束，不重复回放
→ 其它错误：查 ensure

POST /api/marketing/eligibility/ensure
→ 仅 eligible 继续
→ should_redirect=true 时：

POST https://gateway.qwenwork.cn/api/v1/adapter/auth/switch
{"target":"c"}
→ 取新 access_token，后续 replay / claim 改用个人身份

GET /api/marketing/materials?campaign_id=<campaign_id>
→ 找到固定官方案例，核对 file.sha256

GET <官方 case_url>
→ 再次计算案例包 SHA256

POST /api/desktop-sessions/report
→ session_type=super，ISO 时间，真实案例名称

POST /api/desktop-sessions/turns/report
→ status=completed，stop_reason=end_turn，真实案例 prompt

POST /api/marketing/benefits/claim
→ processing / succeeded
```

生产 campaign_id 为 `hd_33f905bd-111b-4ce1-832b-01f1b06b306e`。服务端不接受 `session_type=replay`，只接受 `super / memory_organization`；turn 的可选 `custom_context` 也不接受自定义 replay 字段，因此插件不发送这些额外字段。

已领取后 `ensure` 会变为 `ineligible`，所以先用套餐识别已开通账号，再查 claim，避免误判。插件只在任务未完成时创建回放；案例包哈希变化时停止。processing 通过 `until` 让宿主30秒后复查，其他失败按账号限频6小时；自动签到调度由 Magpie 宿主负责，插件不创建额外定时器。

Native OAuth 已验证：discovery 为 `https://qwenwork.cn/.well-known/openid-configuration`，client_id 为 `qwenwork-desktop-app`，scope 为 `openid offline_access qwen_work`，PKCE S256 + `127.0.0.1` loopback；Growth state 使用规范化渠道和服务端 `tracking_params`。

## 7. 国际站的两份模型目录（2026-11-21 实测；结论已被 §8 取代）

> 2026-12-17 更新：本节当天“`chat-modes` 不进模型列表”的结论已被 §8 的 MaaS 会话通道取代。客户端对 `harness != qoder-cli` 的模式走 `POST /api/desktop-sessions` 换票，再把 `chat-modes` 的 `key` 作为 `model` 发到票面 `base_url` 的 `/v1/chat/completions`；插件现已把 `chat-modes` 的真实模型合并进 `qwenwork-intl` 目录，并按 §8 路由。本节以下内容仅保留为当时的网关直发失败记录。

`qwenwork.ai` 有两份不同的模型目录，不能混用：

| 目录 | 内容 | 可否直接聊天 |
|---|---|---|
| `GET /algo/api/v2/model/list?Encode=1`（scene=`qwork`） | 3 条：`qwork-advanced / qwork-auto / qwork-ultimate` | ✅ 是聊天接口认可的 `model` |
| `GET /api/desktop/chat-modes` | 11 条（2026-12-18 实机目录合计 13 条：3 个 `qwork-*` + 10 个 chat-modes 模型，见 §8），含 `deepseek-flash`（DeepSeek-V4.1-Flash）、`glm-5.3`、`kimi-k3.1-pro` 等 | ❌ 当 `model` 发出去一律 400 `model_not_found` |

`chat-modes` 是桌面客户端模型选择器自己的目录；把它的 `key` 直接当 `model` 发到 `gateway.qwenwork.ai/chat/completions`，实测全部返回 `unknown or disabled model`。附加 `chat_mode` 字段也会被忽略（响应 `model` 仍是 `qwork-auto` 的显示名），说明真正承载 mode 的字段尚未定位。

当时的结论是只把 `qwork` 那 3 条作为可聊天模型；该限制已被 §8 的 MaaS 会话通道解除：`chat-modes` 的模型现在通过换票后的 `base_url` 聊天，`qwork-*` 仍走网关。

另外：`chat-modes` 里 `qwen3.8-flash`、`glm-5.3` 各出现两次（一次显示名是 `Standard` / `Pro`），按 key 去重时要注意显示名撞名。

## 8. 国际版的真实模型通道（MaaS，2026-11-21 逆向客户端 2.0.0.26111901）

桌面客户端有两套执行策略（`runtimeServicesExtension`）：

| 策略 | 判定 | 上游 | 可用模型 |
|---|---|---|---|
| `qoder-cli` | `harness=qoder-cli` | `gateway.qwenwork.ai` | 只有 `qwork-advanced / qwork-auto / qwork-ultimate` |
| `opencode`（`oc`） | 其余 harness | 会话凭据里回传的 `base_url` | chat-modes 里的真实模型（实机目录合计 13 条：3 个 `qwork-*` + 10 个 chat-modes 模型） |

MaaS 两步走：

```text
POST https://gateway.qwenwork.ai/api/desktop-sessions
  header: X-QwenWork-* + X-QwenWork-App-Mode + Authorization: Bearer <宿主 token>
  body:   {"session_id":"<uuid>"}
  → 201 {"access_token":"<JWT>","base_url":"https://api1.qwenwork.ai",
         "expires_at_ms":…,"ttl_ms":7200000,"session_id":"<同一个 uuid>"}

POST <base_url>/v1/chat/completions
  header: Authorization: Bearer <access_token>
  body:   {"model":"deepseek-flash", …}
  → 200
```

要点：

- `model` 用 chat-modes 的 key 原样发送；直发网关会 `400 model_not_found`，因为网关只认三个逻辑档。
- 宿主模型表只暴露干净公开 id（2026-12-17 起）：`deepseek-flash` → `deepseek-v4.1-flash-1017`（显示名 `DeepSeek V4.1 Flash 1017`）；上游 chat-modes / MaaS 仍用 `deepseek-flash`，模型记录里保留 `apiId` / `api.id`。旧 id `deepseek-flash` 继续作为请求别名；MaaS 请求体与网关回落都先把新/旧公开 id 映射回上游 key，回显/SSE 再把上游回声与目录显示名回写为请求公开 id。宿主把模型记录 `api.id`（如 `deepseek-flash`）当 `body.model` 传入时，响应 JSON/SSE 的 `model` 也归一为公开 id `deepseek-v4.1-flash-1017`（`requestedModelIdFor`），真实换模型透传。
- 上下文与 tag（2026-12-18 起）：`context_config`（或 `available_context_windows`）的最大窗口优先于 `max_input_tokens`；真实上下文 >= 1,000,000 统一写 `limit.context = 1,000,000`（前端 `ctxShort` 显示 `1M`，不写 1,048,576 以免渲染成 `1.0M`），不写 K tag；< 1,000,000 保留真实 `limit.context` 并写模型 tag `Math.round(context/1000)+"K"`（如 `900K`、`500K`、`400K`、`259K`）。未知上下文省略 `limit.context`，不写 0；静态已知真实值可用（如 131072 → `limit.context = 131072` + tag `131K`）。已有非上下文 tag 合并为 `500K · 原tag`（≤16 字）；满 1M 时清掉上下文 K tag 但保留原 tag。实时 `chat-modes` 合并读取并合并已有 `provider.models[id].tag`，网关列表失败落入 fallback 且 base 已有同 id 时刷新 `limit` / `tag`。`limit.output` 只在上游 `max_output_tokens` / `max_tokens` 有正值时写入。
- 可用性过滤（2026-12-18 起）：`modelInfos` 与 `parseChatModes` 对 `enable:false` / `visible:false` / `presentation.visible:false` / `is_visible` / `isVisible` / `available:false` / `allowed:false` / `hasAccess:false` / `hasPermission:false` / `disabled:true` / `status=disabled` 等明确不可用条目先过滤（布尔值与字段名大小写稳健；带套餐白名单（`plans` / `allowed_plans`）或 `required_plan` 时按当前账号套餐校验，两者拿不到 plan 时都保守判不可用，plan 对象取 `name`），过滤结果为空才回退完整目录；回退时已知显式禁用 key 仍本地 400（`model_not_found`）拦截；`loader` 把最近一次账号目录的可用 MaaS key 集合与禁用集合分开传给判定，陈旧/禁用 key 直接拦截，不送 MaaS 也不回落网关；目录成功但无 MaaS key（空集合）同样拦截，无快照首次请求放行。`config` 钩子把旧持久化 key `deepseek-flash` 迁到公开 id `deepseek-v4.1-flash-1017` 并使用公开显示名。
- 回显（2026-12-18 复核）：静态已知显示名（如 `DeepSeek-V4.1-Flash`、`Pro`、`Standard｜Qwen3.8-Flash`）与等价 id 按忽略大小写/标点归一，不依赖 `provider.models` 先执行；网关回落分支用当前账号 key 的别名表；200 响应缺 `content-type` 时嗅探为 JSON/SSE 后同样改写，嗅探受 `firstByteTimeoutMs` / `idleTimeoutMs` 约束（不无限等 `clone().text()`），改写响应补正确 `content-type`（`application/json` 或 `text/event-stream`）。宿主按响应 `model` 记录 `usage.served`，与请求的公开 id 一致。
- `base_url` 由签发响应决定，不要写死 `maas.xiaoluozi.cn`（那是客户端的 `ENGINE_MAAS_BASE_URL` 兜底默认值，实测 401）。
- 凭据 TTL 2 小时，客户端提前 10 分钟续期；`session_id` 必须回填一致，否则客户端会判为不一致。
- harness 为 `oc` 的条目才有这几步；`qoder-cli` 条目走原网关签名通道。
