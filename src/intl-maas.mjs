// 千问办公国际版真实模型通道（逆向自桌面客户端 2.0.0.26111901）。
//
// 客户端有两套执行策略（main.js: runtimeServicesExtension）：
//   · qoder-cli  → 走 gateway.qwenwork.ai，model 只能是 qwork-advanced / qwork-auto / qwork-ultimate 三个逻辑档
//   · opencode（harness "oc"）→ 先向网关注册一个桌面会话换 MaaS 凭据，再拿凭据去凭据里回传的 base_url
//
// 第二步才是 11 个真实模型的入口：
//   POST <gateway>/api/desktop-sessions   {"session_id":"<uuid>"}
//     → 201 {access_token, base_url, expires_at_ms, ttl_ms, session_id}
//   POST <base_url>/v1/chat/completions   Authorization: Bearer <access_token>
//     model = chat-modes 里的 key（deepseek-flash / glm-5.3 / kimi-k3.1-pro …）
//
// 直接把这些 key 发到 gateway 会 400 model_not_found —— 这正是「客户端有、插件没有」的原因。
import { randomUUID, createHash } from "node:crypto"
import { classifyUpstreamError } from "./intl-errors.mjs"
import { redactText, truncateRedacted } from "./redact.mjs"
import { stripIntlPrefix, upstreamModelIdOf } from "./intl-model-ids.mjs"
import { availabilityOf, filterAvailable, isModelAvailable, modelOutputOf, planNameOf } from "./model-normalize.mjs"

export const MAAS_MINT_PATH = "/api/desktop-sessions"
export const MAAS_CHAT_PATH = "/v1/chat/completions"

// 与客户端 getQwenWorkClientHeaders 同形；国际版客户端版本（2.1.0-26120204），
// 与国内版（vendor 的 site.app 2.4.4）分开报，别互相借版本号。
const CLIENT = Object.freeze({
  version: "2.1.0",
  release: "2.1.0-26120204",
  build: "26120204",
  channel: "stable",
})

// 缺失 expires_at_ms 时的保守 TTL 上限（10 分钟）；即使上游给了更长的 ttl_ms，
// 没有绝对到期时间就不信超过这个值。
export const CONSERVATIVE_TTL_MS = 10 * 60_000
export const CHAT_MODES_TTL_MS = (() => {
  const n = Number(process.env.QWENWORK_INTL_CHAT_MODES_TTL_MS)
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : 60_000
})()

// 客户端 UA：WAF 对没有 UA 或脚本默认 UA（python-urllib 等）的请求回 200 + HTML 挑战页，
// 只有客户端自己的 UA 才稳定拿到 JSON。所有打这个上游的请求都显式带上它。
export function maasUserAgent() {
  return `qoderwork/${CLIENT.version}`
}

export function maasClientHeaders({ appModeId = "standard", requestId = randomUUID() } = {}) {
  return {
    "User-Agent": maasUserAgent(),
    Accept: "application/json",
    "X-Request-Id": requestId,
    "X-QwenWork-Version": CLIENT.version,
    "X-QwenWork-Release-Version": CLIENT.release,
    "X-QwenWork-Build": CLIENT.build,
    "X-QwenWork-Platform": process.platform,
    "X-QwenWork-Arch": process.arch,
    "X-QwenWork-Channel": CLIENT.channel,
    "X-QwenWork-App-Mode": appModeId,
    // 客户端真实头（媒体/路由类请求才用，带上不冲突）
    "X-Agent-Skills": "qwenwork-router",
  }
}

// 客户端认为 harness 为 "oc" 的模式走 MaaS；qoder-cli 的模式留在网关。
export function isMaasMode(mode) {
  const harness = String(mode?.harness ?? "").trim().toLowerCase()
  if (!harness) return false
  return harness !== "qoder-cli"
}

export function modeKey(mode) {
  return String(mode?.key ?? "").trim()
}

// 厂商目录里 display_name 偶尔是营销档位名（gpt-6.1-sol 写「旗舰 / Flagship」），
// 这里只覆盖确认过的，把显示名写回 id 本身；其它一律用厂商原文。
const DISPLAY_OVERRIDES = Object.freeze({
  "gpt-6.1-sol": "gpt-6.1-sol",
})

export function modeDisplayName(mode) {
  const key = modeKey(mode)
  const override = DISPLAY_OVERRIDES[key]
  if (override) return override
  const names = mode?.i18n?.display_name ?? {}
  const order = ["zh", "zh-CN", "en", "zh-HK", "zh-TW", "ja", "pt-BR"]
  for (const k of order) {
    const v = names?.[k]
    if (typeof v === "string" && v.trim()) return v.trim()
  }
  const first = Object.values(names).find((v) => typeof v === "string" && v.trim())
  return String(first ?? modeKey(mode)).trim()
}

// 上下文窗口：与 vendor windowsOf 同语义——context_config（或 available_context_windows）
// 的最大合法窗口才是真实上下文；max_input_tokens（如 180K）只是默认请求上限，最后才回落。
export function modeContext(mode) {
  const positive = (value) => {
    const n = Number(value)
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  }
  const cfg = mode?.context_config ?? mode?.contextConfig
  let best = 0
  if (cfg && typeof cfg === "object" && !Array.isArray(cfg)) {
    for (const entry of Object.values(cfg)) {
      const n = positive(entry?.token_count)
      if (n > best) best = n
    }
  }
  if (!best) {
    const list = mode?.available_context_windows ?? mode?.availableContextWindows
    if (Array.isArray(list)) {
      for (const value of list) {
        const n = positive(value)
        if (n > best) best = n
      }
    }
  }
  if (best) return best
  for (const key of ["context_length", "contextLength", "max_input_tokens", "maxInputTokens"]) {
    const direct = positive(mode?.[key])
    if (direct) return direct
  }
  return 0
}

// 输出上限：只读上游真实字段，有正值才返回，不猜。
export function modeOutput(mode) {
  return modelOutputOf(mode)
}

// 模型自带的非上下文 tag（若上游返回），交给 runtimeModel 与上下文 K 值合并。
export function modeTag(mode) {
  for (const key of ["tag", "tag_text", "tagText", "badge"]) {
    const value = mode?.[key]
    if (typeof value === "string" && value.trim()) return value.trim()
  }
  return ""
}

export function isModeAvailable(mode, options = {}) {
  return isModelAvailable(mode, options)
}

export function availableModes(modes, { plan = "" } = {}) {
  return filterAvailable(modes, { plan })
}

function stringList(value) {
  if (!Array.isArray(value)) return []
  return value.map((item) => (typeof item === "string" ? item.trim() : "")).filter(Boolean)
}

// 思考档位：只读 chat-modes 真实字段（thinking_config.* / efforts / reasoning_effort），
// 拿不到就留空，不再凭空造一个 "medium"。
export function modeEfforts(mode) {
  if (mode?.is_reasoning !== true) return []
  const tc = mode?.thinking_config ?? {}
  const candidates = [
    tc.efforts,
    tc.thinking_efforts,
    tc.enabled?.efforts,
    tc.supported_efforts,
    mode?.efforts,
    mode?.model_params?.reasoning_efforts,
  ]
  const out = []
  const push = (v) => {
    if (typeof v === "string" && v.trim() && !out.includes(v.trim())) out.push(v.trim())
  }
  for (const list of candidates) for (const v of stringList(list)) push(v)
  push(tc.effort)
  push(tc.enabled?.effort)
  push(mode?.model_params?.reasoning_effort)
  return out
}

export function modeThinking(mode) {
  const efforts = modeEfforts(mode)
  return efforts.length ? efforts[0] : ""
}

function maasMintError(message, fields = {}) {
  return Object.assign(new Error(redactText(message)), fields)
}

// mintMaasSession 换一条 MaaS 凭据。session_id 必须与响应一致（客户端同样校验）。
// 缺失 expires_at_ms 时用保守 TTL：有 ttl_ms 取 min(ttl_ms, 10 分钟)，否则 10 分钟。
export async function mintMaasSession({ accessToken, fetchImpl = fetch, appModeId, timeoutMs = 20_000, now = Date.now } = {}) {
  const token = String(accessToken ?? "").trim()
  if (!token) throw maasMintError("MaaS mint: 缺少登录凭据，请先登录", { status: 401, code: "sign_in_required" })
  const sessionId = randomUUID()
  let res
  try {
    res = await fetchImpl(`https://gateway.qwenwork.ai${MAAS_MINT_PATH}`, {
      method: "POST",
      headers: {
        ...maasClientHeaders({ appModeId }),
        Authorization: `Bearer ${token}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify({ session_id: sessionId }),
      signal: AbortSignal.timeout(timeoutMs),
    })
  } catch (error) {
    const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError"
    const cause = truncateRedacted(error?.message ?? error ?? "", 160)
    throw maasMintError(`MaaS mint: ${timedOut ? "请求超时" : "网络错误"}${cause ? `（${cause}）` : ""}`, {
      status: timedOut ? 504 : 503,
      code: timedOut ? "upstream_timeout" : "upstream_unavailable",
    })
  }
  const text = await res.text()
  if (!res.ok) {
    const classified = classifyUpstreamError({ status: res.status, text, headers: res.headers, phase: "mint", prefix: "MaaS mint：" })
    throw maasMintError(classified.message, {
      status: classified.status,
      code: classified.code,
      signIn: classified.signIn,
      retryAfter: classified.retryAfter,
      classification: classified,
      upstreamStatus: res.status,
    })
  }
  let body
  try {
    body = JSON.parse(text)
  } catch {
    throw maasMintError("MaaS mint: 响应不是 JSON", { status: 502, code: "upstream_error" })
  }
  const minted = String(body?.access_token ?? "").trim()
  const baseUrl = String(body?.base_url ?? "").trim().replace(/\/+$/, "")
  const returnedId = String(body?.session_id ?? "").trim()
  if (!minted) throw maasMintError("MaaS mint: 响应缺少 access_token", { status: 502, code: "internal_error" })
  if (!baseUrl) throw maasMintError("MaaS mint: 响应缺少 base_url", { status: 502, code: "internal_error" })
  if (returnedId && returnedId.toLowerCase() !== sessionId.toLowerCase()) {
    throw maasMintError("MaaS mint: 返回的 session_id 与请求不一致", { status: 502, code: "internal_error" })
  }
  const issuedAt = now()
  const ttlRaw = Number(body?.ttl_ms)
  const ttlMs = Number.isFinite(ttlRaw) && ttlRaw > 0 ? Math.floor(ttlRaw) : 0
  const expiresRaw = Number(body?.expires_at_ms)
  const expiresAt = Number.isFinite(expiresRaw) && expiresRaw > 0
    ? Math.floor(expiresRaw)
    : issuedAt + Math.min(ttlMs || CONSERVATIVE_TTL_MS, CONSERVATIVE_TTL_MS)
  return {
    accessToken: minted,
    baseUrl,
    expiresAt,
    issuedAt,
    ttlMs: Math.max(0, expiresAt - issuedAt),
    sessionId: returnedId || sessionId,
  }
}

// 按账号缓存凭据：提前续期（最多 10 分钟或 TTL 的 20%，优先保守）；失败不缓存；
// 同一 key 并发未命中只 mint 一次（single-flight）；clear 只影响目标账号并作废在途写入。
export function createMaasCache({ clock = () => Date.now(), slackMs = 10 * 60_000 } = {}) {
  const entries = new Map()
  const inflight = new Map()
  const epochs = new Map()
  let globalEpoch = 0

  const slackFor = (hit) => {
    const ttl = Number(hit?.ttlMs)
    if (Number.isFinite(ttl) && ttl > 0) return Math.min(slackMs, Math.floor(ttl * 0.2))
    return slackMs
  }

  return {
    async get(key, mint) {
      const now = clock()
      const hit = entries.get(key)
      if (hit && hit.expiresAt - slackFor(hit) > now) return hit
      const pending = inflight.get(key)
      if (pending) return pending
      const keyEpoch = epochs.get(key) ?? 0
      const gEpoch = globalEpoch
      const task = Promise.resolve()
        .then(mint)
        .then((fresh) => {
          if ((epochs.get(key) ?? 0) === keyEpoch && globalEpoch === gEpoch) entries.set(key, fresh)
          return fresh
        })
        .finally(() => {
          if (inflight.get(key) === task) inflight.delete(key)
        })
      task.catch(() => {})
      inflight.set(key, task)
      return task
    },
    peek(key) {
      return entries.get(key) ?? null
    },
    clear(key) {
      if (key === undefined) {
        entries.clear()
        inflight.clear()
        globalEpoch += 1
        return
      }
      entries.delete(key)
      inflight.delete(key)
      epochs.set(key, (epochs.get(key) ?? 0) + 1)
    },
    size() {
      return entries.size
    },
    pending(key) {
      if (key === undefined) return inflight.size
      return inflight.has(key) ? 1 : 0
    },
  }
}

// ---- chat-modes 目录 -----------------------------------------------------------

// 容错 schema_version：缺失或变更都不拒绝，按 key 去重，未知字段原样保留在入口对象上。
// 账号可用性：enable:false / visible:false / available:false / allowed:false / disabled 等
// 明确不可用条目先过滤；过滤结果为空时回退完整目录（不让列表变空）。
export function parseChatModes(payload, { plan = "" } = {}) {
  let catalog = null
  let schemaVersion = null
  let payloadPlan = ""
  if (Array.isArray(payload)) {
    catalog = payload
  } else if (payload && typeof payload === "object") {
    schemaVersion = payload.schema_version ?? payload.schemaVersion ?? null
    payloadPlan = planNameOf(payload.plan ?? payload.plan_name ?? payload.planName ?? payload.account_plan ?? payload.accountPlan ?? payload?.data?.plan ?? payload?.data?.plan_name ?? payload?.data?.planName)
    if (Array.isArray(payload.catalog)) catalog = payload.catalog
    else if (Array.isArray(payload.modes)) catalog = payload.modes
    else if (Array.isArray(payload.data)) catalog = payload.data
    else if (payload.data && Array.isArray(payload.data.catalog)) catalog = payload.data.catalog
    else if (payload.data && Array.isArray(payload.data.modes)) catalog = payload.data.modes
  }
  const effectivePlan = planNameOf(plan) || payloadPlan
  const list = Array.isArray(catalog) ? catalog : []
  const byKey = new Map()
  const duplicates = []
  for (const entry of list) {
    if (!entry || typeof entry !== "object") continue
    const key = modeKey(entry)
    if (!key) continue
    if (byKey.has(key)) {
      duplicates.push(key)
      // 同 key 的重复条目里优先保留可用的一条
      if (!isModelAvailable(byKey.get(key), { plan: effectivePlan }) && isModelAvailable(entry, { plan: effectivePlan })) {
        byKey.set(key, entry)
      }
      continue
    }
    byKey.set(key, entry)
  }
  const valid = [...byKey.values()]
  const { available, unavailable } = availabilityOf(valid, { plan: effectivePlan })
  const modes = available.length ? available : valid
  const availableKeys = [...new Set(available.map(modeKey).filter(Boolean))]
  const disabledKeys = [...new Set(unavailable.map(modeKey).filter(Boolean))]
  const fallback = available.length === 0 && valid.length > 0
  return { modes, schemaVersion, rawCount: list.length, duplicates, plan: effectivePlan, availableKeys, disabledKeys, fallback }
}

export async function fetchChatModesCatalog({ accessToken, fetchImpl = fetch, timeoutMs = 15_000, signal, plan = "" } = {}) {
  const token = String(accessToken ?? "").trim()
  if (!token) return { modes: [], schemaVersion: null, rawCount: 0, duplicates: [] }
  const signals = signal ? [signal, AbortSignal.timeout(timeoutMs)] : [AbortSignal.timeout(timeoutMs)]
  const res = await fetchImpl("https://gateway.qwenwork.ai/api/desktop/chat-modes", {
    headers: { ...maasClientHeaders(), Authorization: `Bearer ${token}` },
    signal: signals.length > 1 ? AbortSignal.any(signals) : signals[0],
  })
  const text = await res.text()
  if (!res.ok) {
    const classified = classifyUpstreamError({ status: res.status, text, headers: res.headers, phase: "chat-modes" })
    const error = new Error(classified.message)
    error.status = classified.status
    error.code = classified.code
    error.classification = classified
    throw error
  }
  let payload
  try {
    payload = JSON.parse(text)
  } catch {
    const error = new Error("chat-modes: 响应不是 JSON")
    error.status = 502
    error.code = "upstream_error"
    throw error
  }
  const parsed = parseChatModes(payload, { plan })
  return { ...parsed, fetchedAt: Date.now() }
}

// 兼容旧接口：返回过滤后的模式数组。
export async function fetchChatModes(options = {}) {
  const parsed = await fetchChatModesCatalog(options)
  return parsed.modes
}

function authKeyOfToken(token) {
  return createHash("sha256").update(String(token)).digest("hex").slice(0, 16)
}

// chat-modes 缓存：按账号 TTL（默认 60s）、single-flight、失败回 last-good（并标记 stale），
// 失败本身不缓存；没有 last-good 时抛错，由调用方退回 QWENWORK_INTL_MODELS。
export function createChatModesCache({ ttlMs = CHAT_MODES_TTL_MS, clock = () => Date.now(), fetchModes = fetchChatModesCatalog, maxEntries = 64 } = {}) {
  const entries = new Map()
  const lastGood = new Map()
  const inflight = new Map()

  const remember = (map, key, value) => {
    map.delete(key)
    map.set(key, value)
    while (map.size > maxEntries) map.delete(map.keys().next().value)
  }

  return {
    async get(key, { accessToken, fetchImpl, timeoutMs, signal, force = false, plan = "" } = {}) {
      const id = String(key || authKeyOfToken(accessToken ?? ""))
      const now = clock()
      const hit = entries.get(id)
      if (!force && hit && now - hit.fetchedAt < ttlMs) {
        return { ...hit, stale: false, from: "cache" }
      }
      if (force && hit && now - hit.fetchedAt < ttlMs) {
        // 强制刷新跳过缓存命中，但仍与在途请求合并。
      }
      const pending = inflight.get(id)
      if (pending) return pending
      const task = Promise.resolve()
        .then(() => fetchModes({ accessToken, fetchImpl, timeoutMs, signal, plan }))
        .then((snapshot) => {
          const record = {
            modes: Array.isArray(snapshot?.modes) ? snapshot.modes : [],
            schemaVersion: snapshot?.schemaVersion ?? null,
            rawCount: snapshot?.rawCount ?? 0,
            duplicates: snapshot?.duplicates ?? [],
            plan: snapshot?.plan ?? "",
            availableKeys: Array.isArray(snapshot?.availableKeys) ? snapshot.availableKeys : null,
            disabledKeys: Array.isArray(snapshot?.disabledKeys) ? snapshot.disabledKeys : [],
            fallback: snapshot?.fallback === true,
            fetchedAt: snapshot?.fetchedAt ?? clock(),
          }
          remember(entries, id, record)
          remember(lastGood, id, record)
          return { ...record, stale: false, from: "network" }
        })
        .catch((error) => {
          const good = lastGood.get(id)
          if (good) return { ...good, stale: true, from: "last-good", error }
          throw error
        })
        .finally(() => {
          if (inflight.get(id) === task) inflight.delete(id)
        })
      inflight.set(id, task)
      return task
    },
    peek(key) {
      return entries.get(key) ?? null
    },
    peekLastGood(key) {
      return lastGood.get(key) ?? null
    },
    clear(key) {
      if (key === undefined) {
        entries.clear()
        lastGood.clear()
        inflight.clear()
      } else {
        entries.delete(key)
        lastGood.delete(key)
        inflight.delete(key)
      }
    },
    size() {
      return entries.size
    },
    lastGoodSize() {
      return lastGood.size
    },
    inflightSize() {
      return inflight.size
    },
  }
}

// 哪些模型键要走 MaaS：网关只认 qwork-* 三个逻辑档，其余都是客户端目录里的真实模型。
// 公开 id（如 deepseek-v4.1-flash-1017）与旧别名都先映射回上游 key（deepseek-flash）；
// 传入 knownKeys（已确认的 chat-modes key 集合）时再校验成员，避免旧配置残留键被送去 MaaS。
// knownKeys 为 null / undefined 表示还没有目录快照（放行首次请求）；空 Set / 空数组表示
// 目录已成功读取但没有任何 MaaS key（拦截陈旧/禁用 key）。
export function isMaasChatModel(model, knownKeys) {
  const bare = stripIntlPrefix(model)
  const id = upstreamModelIdOf(bare)
  if (!id || id.startsWith("qwork-")) return false
  if (knownKeys instanceof Set) return knownKeys.has(id)
  if (Array.isArray(knownKeys)) return knownKeys.includes(id)
  return true
}

function decodeBody(raw) {
  if (typeof raw === "string") return raw
  if (raw instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(raw))
  if (ArrayBuffer.isView(raw)) return new TextDecoder().decode(new Uint8Array(raw.buffer, raw.byteOffset, raw.byteLength))
  return ""
}

// 读取请求体文本：兼容 init.body 的字符串 / Buffer / Uint8Array，以及 input 为 Request 对象
// （与 vendor 的 bodyText 同思路）；读不到返回空串，由调用方按解析失败处理。
export async function requestBodyText(input, init) {
  if (init !== undefined) {
    const raw = init?.body
    if (raw != null) return decodeBody(raw)
    if (input instanceof Request) {
      try {
        return await input.clone().text()
      } catch {
        return ""
      }
    }
    return ""
  }
  if (input instanceof Request) {
    try {
      return await input.clone().text()
    } catch {
      return ""
    }
  }
  return decodeBody(input)
}

export async function requestModelOf(input, init) {
  const raw = await requestBodyText(input, init)
  if (!raw) return ""
  try {
    return String(JSON.parse(raw)?.model ?? "")
  } catch {
    return ""
  }
}
