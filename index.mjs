// 千问办公：独立 Magpie 供应商插件，免费领基础会员与500积分。
// 聊天、设备登录与续期复用本机当前 0.2.71 协议；本文件装配固定渠道与自动会员任务。
import { protocol, _internal as qwenWorkInternal } from "./src/vendor/qoder.mjs"
import { usageWindow } from "./src/quota.mjs"
import { uidOf } from "./src/credential.mjs"
import { ICON } from "./src/icon.mjs"
import { normalizeDistributionChannel, parseAttribution, withAttribution } from "./src/growth.mjs"
import { pacedFetch } from "./src/paced-fetch.mjs"
import { runDesktopCampaignCheckin } from "./src/campaign.mjs"
import { createHash } from "node:crypto"
import {
  MAAS_CHAT_PATH,
  CONSERVATIVE_TTL_MS,
  availableModes,
  createChatModesCache,
  createMaasCache,
  fetchChatModesCatalog,
  isMaasChatModel,
  isMaasMode,
  maasUserAgent,
  mintMaasSession,
  modeContext,
  modeDisplayName,
  modeEfforts,
  modeKey,
  modeOutput,
  modeTag,
  requestBodyText,
  requestModelOf,
} from "./src/intl-maas.mjs"
import { classifyUpstreamError, errorResponseFromClassification, isAuthLapsedClassification } from "./src/intl-errors.mjs"
import { buildEchoAliases, rewriteServedModelResponse } from "./src/intl-echo.mjs"
import { createRequestGate } from "./src/request-gate.mjs"
import { redactText, truncateRedacted } from "./src/redact.mjs"
import { isIntlMappedModel, publicDisplayNameOf, publicModelIdOf, requestedModelIdFor, upstreamModelIdOf } from "./src/intl-model-ids.mjs"
import { availabilityOf, normalizeModelLimit, planOfAccount, qwenworkModelAliases } from "./src/model-normalize.mjs"
import { createQwenWorkReuseMethods, latestQwenWorkCredential, qwenWorkDisplayName, syncQwenWorkCredentialFamily } from "./src/qwenwork-import.mjs"

const PROVIDER = "qwenwork-affiliate"
const PROVIDER_NAME = "千问办公 QwenWork"
// 推广归因渠道：官网直发哨兵 website（不挂任何推广渠道）。
// src/growth.mjs 把 website 当哨兵处理：parseAttribution 回空归因，withAttribution 原样返回登录 URL。
// 不再使用已停用的 xingdoukejidownload162，也不用自拟渠道号。
const DEFAULT_ATTRIBUTION_ID = "website"
const SITE = Object.freeze({ ...qwenWorkInternal.SITES.qwenwork, id: PROVIDER, name: PROVIDER_NAME })
const makeQwenWork = protocol.makePlugin(SITE)

// 国内版自动签到默认关闭：宿主每日调度会调用 auth.checkin，关闭时立刻返回 inactive，不发网络请求。
const AUTO_CHECKIN_OPTION = Object.freeze({
  key: "auto_checkin",
  label: "自动签到",
  description: "开启后宿主每日自动执行会员福利签到（默认关闭，减少自动行为与账号风险）",
  default: false,
  labels: { en: "Auto check-in" },
  descriptions: { en: "Run the daily membership benefit check-in from the host (off by default)." },
  placement: "top",
})

const CHECKIN_CLAIMED_TTL_MS = 12 * 60 * 60_000
const CHECKIN_FAILED_TTL_MS = 6 * 60 * 60_000
const CHECKIN_PROCESSING_TTL_MS = 30_000

function accountKeyOf(auth) {
  const uid = uidOf(auth)
  return uid ? String(uid) : ""
}

function withModelCapabilities(model) {
  const input = new Set(Array.isArray(model?.modalities?.input) ? model.modalities.input : ["text"])
  const output = new Set(Array.isArray(model?.modalities?.output) ? model.modalities.output : ["text"])
  const inputCapabilities = {
    text: input.has("text"),
    image: input.has("image"),
    audio: input.has("audio"),
    video: input.has("video"),
    pdf: input.has("pdf"),
    ...model?.capabilities?.input,
  }
  for (const key of ["text", "image", "audio", "video", "pdf"]) inputCapabilities[key] = inputCapabilities[key] === true
  return {
    ...model,
    capabilities: {
      ...model?.capabilities,
      input: inputCapabilities,
      output: { text: output.has("text"), ...model?.capabilities?.output },
    },
  }
}

function withModelMapCapabilities(models) {
  return Object.fromEntries(Object.entries(models ?? {}).map(([id, model]) => [id, withModelCapabilities(model)]))
}

function memberWindow(base) {
  const active = /基础/.test(String(base?.plan ?? ""))
  return usageWindow({
    name: "千问办公 · 会员福利",
    used: 0,
    aside: true,
    display: active ? "个人基础版生效中 · 500月度积分" : "自动领取基础版与500积分；结果以服务端为准",
  })
}

function optionOnOf(ctx, provider, key, fallback = false) {
  const read = ctx?.magpie?.option
  if (typeof read !== "function") return fallback
  try {
    const value = read(provider, key)
    return value === undefined || value === null ? fallback : value === true
  } catch {
    return fallback
  }
}

export const QwenWorkAffiliateAuthPlugin = async (ctx = {}, _options = {}) => {
  const base = await makeQwenWork(ctx)
  const campaignAttempts = new Map()
  // 跨账号串行：宿主可能同时为多个账号调用 checkin；请求串行 + 随机抖动，避免并发打上游。
  let checkinChain = Promise.resolve()
  const jitterOption = _options?.checkinJitterMs
  const checkinJitter = () => {
    if (typeof jitterOption === "function") return Math.max(0, Number(jitterOption()) || 0)
    if (typeof jitterOption === "number") return Math.max(0, jitterOption)
    return 800 + Math.floor(Math.random() * 1400)
  }
  const serializedCheckin = (fn) => {
    const run = checkinChain.then(async () => {
      const delay = checkinJitter()
      if (delay > 0) await new Promise((resolve) => setTimeout(resolve, delay))
      return fn()
    })
    checkinChain = run.catch(() => {})
    return run
  }
  const oauth = base.auth.methods.find((method) => method.type === "oauth")
  if (!oauth) throw new Error("千问办公设备登录入口不可用")
  const reuseMethods = createQwenWorkReuseMethods({
    attributionId: DEFAULT_ATTRIBUTION_ID,
    ...(_options?.qwenWorkImport ?? {}),
  })

  const method = {
    ...oauth,
    label: "Sign in with QwenWork",
    prompts: [],
    async authorize() {
      const attribution = parseAttribution(DEFAULT_ATTRIBUTION_ID)
      const flow = await oauth.authorize()
      return {
        ...flow,
        opened: process.env.QWENWORK_NO_BROWSER === "1" ? true : flow.opened,
        url: withAttribution(flow.url, attribution),
        instructions: "在官方页面完成千问办公授权即可；会员任务需在插件选项开启“自动签到”后由宿主执行。",
        async callback(code) {
          const result = await flow.callback(code)
          if (result?.type !== "success") return result
          return {
            ...result,
            attributionId: DEFAULT_ATTRIBUTION_ID,
          }
        },
      }
    },
  }

  return {
    ...base,
    async config(cfg) {
      await base.config(cfg)
      const provider = cfg.provider?.[PROVIDER]
      if (provider?.models) provider.models = withModelMapCapabilities(provider.models)
    },
    provider: {
      ...base.provider,
      async models(provider, options) {
        const models = await base.provider.models(provider, options)
        return withModelMapCapabilities(models)
      },
    },
    auth: {
      ...base.auth,
      provider: PROVIDER,
      icon: ICON,
      options: [AUTO_CHECKIN_OPTION],
      methods: [...reuseMethods, method, ...base.auth.methods.filter((item) => item !== oauth)],
      async refresh(auth, provider) {
        const shared = latestQwenWorkCredential(auth?.uid, _options?.qwenWorkImport)
        const sharedAuth = shared?.credential ?? auth
        if (shared && sharedAuth.access !== auth?.access
          && Number(sharedAuth.expires ?? 0) > Number(auth?.expires ?? 0)
          && Number(sharedAuth.expires ?? 0) > Date.now() + 60_000) {
          const displayName = qwenWorkDisplayName({ ...auth, ...sharedAuth })
          return { ...auth, ...sharedAuth, accountId: displayName, cardName: displayName, attributionId: DEFAULT_ATTRIBUTION_ID }
        }
        const refreshed = await base.auth.refresh(sharedAuth, provider)
        if (!refreshed) return refreshed
        syncQwenWorkCredentialFamily({ uid: auth?.uid, previous: sharedAuth, refreshed, ...(_options?.qwenWorkImport ?? {}) })
        const displayName = qwenWorkDisplayName({ ...auth, ...refreshed })
        return {
          ...auth,
          ...refreshed,
          accountId: displayName,
          cardName: displayName,
          attributionId: DEFAULT_ATTRIBUTION_ID,
        }
      },
      // 国内版出站节奏 + 429/503 冷却，与国际版共用同一包装（src/paced-fetch.mjs）。
      // 只包 fetch，不读 body —— 流式响应原样交回宿主。
      async loader(getAuth) {
        const inner = await base.auth.loader(getAuth)
        const innerFetch = inner?.fetch
        if (typeof innerFetch !== "function") return inner
        return {
          ...inner,
          fetch: pacedFetch({ innerFetch, getAuth, label: "qwenwork" }),
        }
      },
      async usage(getAuth, provider) {
        const usage = await base.auth.usage(getAuth, provider)
        return {
          ...usage,
          windows: [...(Array.isArray(usage?.windows) ? usage.windows : []), memberWindow(usage)],
        }
      },
      async checkin(getAuth) {
        // 在调用点实时读选项：切换开关不会重跑工厂（HOOKS 四之一）。
        if (!optionOnOf(ctx, PROVIDER, AUTO_CHECKIN_OPTION.key, false)) {
          return { outcome: "inactive", message: "自动签到默认关闭；请在插件选项开启“自动签到”后重试" }
        }
        const auth = await getAuth()
        if (!auth?.access) return { outcome: "inactive", message: "未登录，无法检查会员福利" }
        const key = accountKeyOf(auth) || "default"
        const previous = campaignAttempts.get(key)
        const retryMs = previous?.result?.claimStatus === "processing"
          ? CHECKIN_PROCESSING_TTL_MS
          : previous?.result?.outcome === "claimed"
            ? CHECKIN_CLAIMED_TTL_MS
            : CHECKIN_FAILED_TTL_MS
        if (previous && Date.now() - previous.at < retryMs) {
          if (previous.result.outcome === "claimed") return { ...previous.result, outcome: "done" }
          return previous.result
        }
        return serializedCheckin(async () => {
          const cached = campaignAttempts.get(key)
          if (cached && Date.now() - cached.at < retryMs) {
            if (cached.result.outcome === "claimed") return { ...cached.result, outcome: "done" }
            return cached.result
          }
          let result
          try {
            result = await runDesktopCampaignCheckin({ accessToken: auth.access })
            if (result?.outcome === "captcha") {
              result = { ...result, message: truncateRedacted(result.message ?? "需要完成验证码/滑块验证，请到官方客户端手动签到", 300) }
            }
          } catch (error) {
            const rawMessage = String(error?.message ?? error ?? "")
            if (error?.captcha) {
              result = {
                outcome: "captcha",
                message: `签到需要完成验证码/滑块验证，请到千问办公官方客户端手动签到（插件不代解验证码）：${truncateRedacted(rawMessage, 160)}`,
                captcha: true,
              }
            } else {
              result = {
                outcome: "failed",
                message: `签到未完成：${truncateRedacted(rawMessage, 160)}`,
                code: String(error?.code ?? "upstream_error"),
              }
            }
          }
          campaignAttempts.set(key, { at: Date.now(), result })
          return result
        })
      },
    },
  }
}

// 千问办公国际版（qwenwork.ai）：走站点自己的设备包装器，不挂邀请/归因与桌面会员任务
// （那两者只在国内站存在），所以直接用 vendor 的插件。
const INTL_PROVIDER = "qwenwork-intl"
const INTL_PROVIDER_NAME = "千问办公国际版 QwenWork Intl"
const INTL_SITE = Object.freeze({ ...qwenWorkInternal.SITES["qwenwork-intl"], id: INTL_PROVIDER, name: INTL_PROVIDER_NAME })
const INTL_FALLBACK_MODELS = Array.isArray(INTL_SITE.models) ? INTL_SITE.models : []
const intlBase = protocol.makePlugin(INTL_SITE)

// 国际版的真实模型：网关只认 3 个 qwork 档，其余真实模型走 MaaS 会话通道
// （mint → base_url + access_token）。这里负责模型补全与请求改写，见 src/intl-maas.mjs。
const intlMaasCache = createMaasCache()

function intlAuthKey(auth) {
  const raw = String(auth?.uid ?? auth?.userId ?? auth?.access ?? "")
  return raw ? createHash("sha256").update(raw).digest("hex").slice(0, 16) : "anonymous"
}

function intlMaasError({ status, code, message, signIn = "", retryAfter }) {
  const headers = {
    "Content-Type": "application/json",
    ...(signIn ? { "X-Magpie-Sign-In": signIn } : {}),
    ...(Number(retryAfter) > 0 ? { "Retry-After": String(Math.ceil(Number(retryAfter))) } : {}),
  }
  return new Response(JSON.stringify({ error: { message: redactText(String(message ?? "")), type: "qoder_error", code, status } }), {
    status,
    headers,
  })
}

// 把 MaaS mint / 网络异常翻成明确的错误响应，绝不带真实模型 key 回落网关。
function intlMintFailure(error) {
  if (error?.classification) return error.classification
  const status = Number(error?.status) || 0
  const code = String(error?.code ?? "")
  const detail = truncateRedacted(error?.message ?? error ?? "MaaS mint failed", 240)
  const retryAfter = Number(error?.retryAfter) > 0 ? Number(error.retryAfter) : undefined
  const fail = (s, c, signIn = "", message) => ({
    status: s,
    code: c,
    signIn,
    retryAfter,
    message: message ?? `QwenWork Intl：${detail}`,
  })
  if (code === "sign_in_required") return fail(401, "sign_in_required", "expired", "QwenWork Intl：尚未登录或缺少凭据，请先登录")
  if (code === "session_expired" || status === 401) return fail(401, "session_expired", "expired")
  if (status === 403) {
    const classified = classifyUpstreamError({ status, text: detail, prefix: "MaaS mint：" })
    return classified
  }
  if (code === "upstream_timeout" || status === 504 || error?.name === "TimeoutError" || error?.name === "AbortError") {
    return fail(504, "upstream_timeout", "", `QwenWork Intl：换取 MaaS 会话超时${detail ? `（${detail}）` : ""}`)
  }
  if (code === "rate_limited" || status === 429) return fail(429, "rate_limited", "", `QwenWork Intl：换取 MaaS 会话被限流${detail ? `（${detail}）` : ""}`)
  if (code === "internal_error") return fail(502, "internal_error", "", `QwenWork Intl：换取 MaaS 会话的响应字段异常${detail ? `（${detail}）` : ""}`)
  if (code === "upstream_error") return fail(502, "upstream_error", "", `QwenWork Intl：换取 MaaS 会话失败${detail ? `（${detail}）` : ""}`)
  if (code === "upstream_unavailable" || status >= 500 || status === 0) {
    return fail(503, "upstream_unavailable", "", `QwenWork Intl：换取 MaaS 会话的上游暂不可用${detail ? `（${detail}）` : ""}`)
  }
  return fail(502, "upstream_error", "", `QwenWork Intl：换取 MaaS 会话失败${detail ? `（${detail}）` : ""}`)
}

function intlSendFailure(error, { timedOut = false } = {}) {
  const name = String(error?.name ?? "")
  const detail = truncateRedacted(error?.message ?? error ?? "", 200)
  const isTimeout = timedOut || name === "TimeoutError" || name === "AbortError"
  if (isTimeout) {
    return {
      status: 504,
      code: "upstream_timeout",
      message: `QwenWork Intl：MaaS 聊天请求超时${detail ? `（${detail}）` : ""}`,
      signIn: "",
    }
  }
  return {
    status: 503,
    code: "upstream_unavailable",
    message: `QwenWork Intl：MaaS 聊天网络请求失败${detail ? `（${detail}）` : ""}`,
    signIn: "",
  }
}

function intlSignInLapsed(classified) {
  const base = classified?.message ? redactText(classified.message) : "登录已失效"
  return errorResponseFromClassification({
    status: 401,
    code: "session_expired",
    signIn: "expired",
    message: `QwenWork Intl：重新签发 MaaS 凭据后仍被拒绝，请重新登录（sign in again）。${base}`,
  })
}

function intlCooldownResponse(remainingMs) {
  const retryAfter = Math.max(1, Math.ceil(remainingMs / 1000))
  return intlMaasError({
    status: 429,
    code: "rate_limited",
    retryAfter,
    message: `QwenWork Intl：账号处于限流/风控冷却中，请 ${retryAfter} 秒后再试`,
  })
}

const INTL_CHAT_TIMEOUTS = Object.freeze({
  requestMs: 120_000,
  firstByteMs: 120_000,
  idleMs: 300_000,
})

function intlBadRequest(message) {
  return intlMaasError({ status: 400, code: "invalid_request", message })
}

function bareModelId(model) {
  const text = String(model ?? "").trim()
  const slash = text.indexOf("/")
  return slash > 0 ? text.slice(slash + 1) : text
}

// 宿主模型表只暴露干净公开 id；上游真实 id 保留在 apiId / api.id。
function withIntlPublicModelIds(models) {
  const out = {}
  for (const [id, entry] of Object.entries(models ?? {})) {
    const bare = bareModelId(id)
    const publicId = requestedModelIdFor(bare)
    const mapped = isIntlMappedModel(bare)
    const nextId = mapped ? publicId : id
    if (Object.prototype.hasOwnProperty.call(out, nextId)) continue
    if (!mapped) {
      out[id] = entry
      continue
    }
    const upstreamId = upstreamModelIdOf(bare)
    const mappedName = publicDisplayNameOf(upstreamId)
    out[nextId] = {
      ...entry,
      id: nextId,
      ...(mappedName ? { name: mappedName } : {}),
      apiId: upstreamId,
      ...(entry?.api && typeof entry.api === "object" ? { api: { ...entry.api, id: upstreamId } } : {}),
    }
  }
  return out
}

export const QwenWorkIntlAuthPlugin = async (ctx = {}, options = {}) => {
  const base = await intlBase(ctx, options)
  const baseLoader = base?.auth?.loader
  const timeouts = { ...INTL_CHAT_TIMEOUTS, ...(options?.chatTimeouts ?? {}) }
  const intlModesCache = createChatModesCache(options?.modesCache ?? {})
  const intlGate = createRequestGate(options?.gateOptions ?? {})
  // 账号 key -> 最近一次 chat-modes 快照（供回显等价显示名映射；失败保留上一次）
  const intlAliasModes = new Map()
  // 账号 key -> 最近一次目录可用性快照 { knownKeys, disabledKeys, fallback }：
  // knownKeys 只含按账号套餐可用的 MaaS key；disabledKeys 记录显式禁用/不可用的 key，
  // 即使列表过滤为空回退到完整目录也保留禁用约束，不因回退放行。
  const intlAvailability = new Map()

  // 最近一次账号目录快照；没有快照返回 null（与「有快照但为空」区分）。
  const latestModesFor = (key) => {
    if (!key) return null
    if (intlAliasModes.has(key)) return intlAliasModes.get(key)
    const good = intlModesCache.peekLastGood(key)
    if (good && Array.isArray(good.modes)) return good.modes
    const cached = intlModesCache.peek(key)
    if (cached && Array.isArray(cached.modes)) return cached.modes
    return null
  }

  const deriveAvailability = (record) => {
    const modes = Array.isArray(record?.modes) ? record.modes : []
    const plan = String(record?.plan ?? "")
    const evaluated = availabilityOf(modes, { plan })
    const knownKeys = new Set(
      Array.isArray(record?.availableKeys)
        ? record.availableKeys
        : evaluated.available.map(modeKey).filter(Boolean),
    )
    const disabledKeys = new Set([
      ...(Array.isArray(record?.disabledKeys) ? record.disabledKeys : []),
      ...evaluated.unavailable.map(modeKey).filter(Boolean),
    ])
    const fallback = typeof record?.fallback === "boolean"
      ? record.fallback
      : evaluated.available.length === 0 && modes.length > 0
    return { knownKeys, disabledKeys, fallback }
  }

  const availabilityFor = (key) => {
    if (!key) return null
    if (intlAvailability.has(key)) return intlAvailability.get(key)
    const good = intlModesCache.peekLastGood(key)
    if (good && Array.isArray(good.modes)) return deriveAvailability(good)
    const cached = intlModesCache.peek(key)
    if (cached && Array.isArray(cached.modes)) return deriveAvailability(cached)
    return null
  }

  const aliasesFor = (model, key) => {
    const modes = latestModesFor(key) ?? []
    const requested = requestedModelIdFor(model)
    const aliases = new Set(buildEchoAliases(requested, modes))
    const bare = bareModelId(requested)
    const upstreamId = upstreamModelIdOf(bare)
    const mappedName = publicDisplayNameOf(upstreamId)
    if (mappedName) aliases.add(mappedName)
    const knownIds = new Set([bare, upstreamId])
    for (const id of knownIds) for (const alias of qwenworkModelAliases(id)) aliases.add(alias)
    for (const m of INTL_FALLBACK_MODELS) {
      if (knownIds.has(m?.id) && typeof m?.name === "string" && m.name.trim()) aliases.add(m.name.trim())
    }
    return [...aliases]
  }

  // 最近一次账号目录里真实可用的 MaaS key 集合；无快照返回 null（放行首次请求），
  // 目录成功但没有 MaaS key 时返回空 Set（拦截陈旧/禁用 key）。
  const knownKeysFor = (key) => {
    const state = availabilityFor(key)
    return state ? state.knownKeys : null
  }

  const timeoutSignal = (ms, external) => {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort(new DOMException("QwenWork Intl chat timeout", "TimeoutError"))
    }, ms)
    const onAbort = () => controller.abort(external?.reason)
    external?.addEventListener?.("abort", onAbort, { once: true })
    const cleanup = () => {
      clearTimeout(timer)
      external?.removeEventListener?.("abort", onAbort)
    }
    const signal = external ? AbortSignal.any([external, controller.signal]) : controller.signal
    return { signal, cleanup, isTimedOut: () => timedOut }
  }

  return {
    ...base,
    provider: {
      ...base.provider,
      async models(provider, opts = {}) {
        const models = withIntlPublicModelIds(await base.provider.models(provider, opts))
        try {
          const auth = opts?.auth
          if (!auth?.access) return models
          const key = intlAuthKey(auth)
          const authPlan = planOfAccount(auth)
          const snapshot = await intlModesCache.get(key, {
            accessToken: auth.access,
            fetchImpl: opts?.fetchImpl,
            timeoutMs: opts?.timeoutMs,
            signal: opts?.signal,
            plan: authPlan,
          })
          const plan = authPlan || String(snapshot?.plan ?? "").trim()
          const rawModes = Array.isArray(snapshot?.modes) ? snapshot.modes : []
          // 账号可用性过滤（enable/visible/available/allowed 等）；为空时回退完整目录。
          const modes = availableModes(rawModes, { plan })
          // 快照成功（含空目录）就记录，供 loader 区分「无快照」与「目录里没有 MaaS key」。
          intlAliasModes.set(key, modes)
          const availability = deriveAvailability({
            modes: rawModes,
            plan,
            availableKeys: snapshot?.availableKeys,
            disabledKeys: snapshot?.disabledKeys,
            fallback: snapshot?.fallback,
          })
          intlAvailability.set(key, availability)
          const configuredModels = provider?.models && typeof provider.models === "object" ? provider.models : {}
          const merged = { ...models }
          for (const mode of modes) {
            if (!isMaasMode(mode)) continue
            const upstreamId = modeKey(mode)
            if (!upstreamId) continue
            const publicId = publicModelIdOf(upstreamId)
            if (!publicId) continue
            const configured = configuredModels[publicId] ?? configuredModels[upstreamId] ?? {}
            const existing = merged[publicId]
            const efforts = modeEfforts(mode)
            const context = modeContext(mode)
              || Number(existing?.limit?.context) || Number(configured?.limit?.context) || Number(configured?.context) || 0
            const output = modeOutput(mode)
              || Number(existing?.limit?.output) || Number(configured?.limit?.output) || Number(configured?.output) || 0
            // 合并已有 provider.models[id].tag 与目录 modeTag，再由归一规则拼上下文 K tag。
            const tags = [existing?.tag, configured?.tag, modeTag(mode)].filter((value) => typeof value === "string" && value.trim())
            if (existing) {
              const { limit, tag } = normalizeModelLimit({ context, output, tag: tags.join(" · ") })
              const next = { ...existing, limit, ...(tag ? { tag } : {}) }
              if (!tag) delete next.tag
              merged[publicId] = next
              continue
            }
            merged[publicId] = qwenWorkInternal.runtimeModel(INTL_SITE, {
              id: publicId,
              apiId: upstreamId,
              name: publicDisplayNameOf(upstreamId) || modeDisplayName(mode) || configured?.name || publicId,
              context: context || undefined,
              output: output || undefined,
              tag: tags.join(" · "),
              images: mode?.is_vl === true || configured?.capabilities?.input?.image === true || configured?.attachment === true,
              efforts,
              free: false,
              rate: 0,
            })
          }
          // qwork-* 逻辑档走网关（非 MaaS）：chat-modes 明确 enable:false / 不可用的档位不得列出，
          // 网关 listing 返回的同名条目也按禁用集合过滤。
          if (availability.disabledKeys.size) {
            for (const id of Object.keys(merged)) {
              const bare = bareModelId(id)
              if (!/^qwork-/i.test(bare)) continue
              if (availability.disabledKeys.has(bare) || availability.disabledKeys.has(id)) delete merged[id]
            }
          }
          return withIntlPublicModelIds(merged)
        } catch {
          // 目录读不到且没有 last-good：维持网关那 3 个，不影响登录与聊天
          return models
        }
      },
    },
    auth: {
      ...base.auth,
      async loader(getAuth) {
        const inner = await baseLoader(getAuth)
        const innerFetch = inner?.fetch
        if (typeof innerFetch !== "function") return inner
        const routeFetch = async (input, init = {}) => {
            const url = typeof input === "string" ? input : input instanceof URL ? input.href : input?.url
            let path = ""
            try {
              path = new URL(String(url)).pathname
            } catch {
              return innerFetch(input, init)
            }
            if (!path.endsWith("/chat/completions")) return innerFetch(input, init)
            const rawBody = await requestBodyText(input, init)
            let payload
            try {
              payload = JSON.parse(rawBody)
            } catch {
              return intlBadRequest("QwenWork Intl：请求体不是 JSON")
            }
            const model = String(payload?.model ?? "").trim()
            const bare = bareModelId(model)
            const upstreamId = upstreamModelIdOf(bare)
            const requestedModel = requestedModelIdFor(model)
            let auth = null
            let authError = null
            try {
              auth = await getAuth()
            } catch (error) {
              authError = error
            }
            const key = auth?.access ? intlAuthKey(auth) : ""
            const availability = availabilityFor(key)
            const knownKeys = availability ? availability.knownKeys : null
            const maasLike = isMaasChatModel(model)
            if (maasLike && availability) {
              const upstreamKey = upstreamModelIdOf(bare)
              if (availability.disabledKeys.has(upstreamKey)) {
                // 账号目录明确禁用/不可用的 key：本地拦截，不送 MaaS 也不回落网关；
                // 目录过滤为空回退时仍保留禁用约束（本地 400）。
                return intlMaasError({
                  status: availability.fallback ? 400 : 404,
                  code: "model_not_found",
                  message: availability.fallback
                    ? `QwenWork Intl：模型已被当前账号目录禁用或不可用（${bare}）`
                    : `QwenWork Intl：模型不可用或未在账号目录中（${bare}）`,
                })
              }
              if (!isMaasChatModel(model, knownKeys)) {
                // 陈旧 key：最近一次账号目录里没有这个模型，直接 404，不送 MaaS 也不回落网关。
                return intlMaasError({
                  status: 404,
                  code: "model_not_found",
                  message: `QwenWork Intl：模型不可用或未在账号目录中（${bare}）`,
                })
              }
            }
            if (!maasLike) {
              // qwork-* 等网关逻辑档：chat-modes 明确禁用/不可用时本地 400，不调用网关。
              if (availability && /^qwork-/i.test(bare)
                && (availability.disabledKeys.has(bare) || availability.disabledKeys.has(upstreamId))) {
                return intlMaasError({
                  status: 400,
                  code: "model_not_found",
                  message: `QwenWork Intl：模型已被当前账号目录禁用或不可用（${bare}）`,
                })
              }
              // 网关回落：新/旧公开 id 也映射回上游 key 再发给网关；
              // 响应回显统一改写为请求的公开 id（映射模型与 qwork-* 同一规则）。
              const mapped = isIntlMappedModel(bare)
              let fallbackInput = input
              let fallbackInit = init
              if (mapped && bare !== upstreamId) {
                const rewritten = JSON.stringify({ ...payload, model: upstreamId })
                if (init && init.body !== undefined && init.body !== null) fallbackInit = { ...init, body: rewritten }
                else if (input instanceof Request) fallbackInput = new Request(input, { body: rewritten })
                else fallbackInit = { ...(init ?? {}), body: rewritten }
              }
              const fallbackRes = await innerFetch(fallbackInput, fallbackInit)
              if (!requestedModel) return fallbackRes
              try {
                return await rewriteServedModelResponse(fallbackRes, requestedModel, {
                  aliases: aliasesFor(requestedModel, key),
                  firstByteTimeoutMs: timeouts.firstByteMs,
                  idleTimeoutMs: timeouts.idleMs,
                  timeoutMessage: "网关回落响应超时",
                })
              } catch (error) {
                const timedOut = error?.name === "TimeoutError" || error?.name === "AbortError"
                if (timedOut) {
                  return intlMaasError({
                    status: 504,
                    code: "upstream_timeout",
                    message: "QwenWork Intl：网关回落响应超时",
                  })
                }
                return intlMaasError(intlSendFailure(error))
              }
            }
            if (authError) return intlMaasError(intlMintFailure(authError))
            if (!auth?.access) {
              return intlMaasError({ status: 401, code: "sign_in_required", message: "QwenWork Intl：缺少登录凭据，请先登录", signIn: "expired" })
            }
            const body = JSON.stringify({ ...payload, model: upstreamId })
            const stream = payload?.stream === true
            const aliases = aliasesFor(requestedModel, key)

            // 冷却期内不发上游（429/403 后的账号冷却）
            const cooling = intlGate.cooldownRemaining(key)
            if (cooling > 0) return intlCooldownResponse(cooling)

            let release
            try {
              release = await intlGate.acquire(key, init?.signal)
            } catch (error) {
              return intlMaasError(intlSendFailure(error, { timedOut: true }))
            }
            let released = false
            const releaseOnce = () => {
              if (released) return
              released = true
              try {
                release()
              } catch {}
            }

            const send = async (credential) => {
              const reqTimeout = timeoutSignal(stream ? timeouts.firstByteMs : timeouts.requestMs, init?.signal)
              let res
              try {
                res = await fetch(`${credential.baseUrl}${MAAS_CHAT_PATH}`, {
                  method: "POST",
                  headers: {
                    "User-Agent": maasUserAgent(),
                    Accept: stream ? "text/event-stream" : "application/json",
                    "Content-Type": "application/json",
                    Authorization: `Bearer ${credential.accessToken}`,
                  },
                  body,
                  signal: reqTimeout.signal,
                })
              } catch (error) {
                reqTimeout.cleanup()
                return { error, timedOut: reqTimeout.isTimedOut() || init?.signal?.aborted === true }
              }
              return { res, reqTimeout }
            }

            let credential
            try {
              credential = await intlMaasCache.get(key, () => mintMaasSession({ accessToken: auth.access }))
            } catch (error) {
              releaseOnce()
              return intlMaasError(intlMintFailure(error))
            }

            let attempt = 0
            while (true) {
              let sent
              try {
                sent = await send(credential)
              } catch (error) {
                releaseOnce()
                return intlMaasError(intlSendFailure(error, { timedOut: true }))
              }
              if (sent.error) {
                releaseOnce()
                return intlMaasError(intlSendFailure(sent.error, { timedOut: sent.timedOut }))
              }
              let res = sent.res
              const reqTimeout = sent.reqTimeout

              if (!res.ok) {
                let text = ""
                try {
                  text = await res.text()
                } catch (error) {
                  reqTimeout.cleanup()
                  releaseOnce()
                  return intlMaasError(intlSendFailure(error, { timedOut: reqTimeout.isTimedOut() }))
                }
                reqTimeout.cleanup()
                if (reqTimeout.isTimedOut() || init?.signal?.aborted) {
                  releaseOnce()
                  return intlMaasError(intlSendFailure(new DOMException("timeout", "TimeoutError"), { timedOut: true }))
                }
                const classified = classifyUpstreamError({ status: res.status, text, headers: res.headers, phase: "chat", prefix: "QwenWork Intl：" })
                if (isAuthLapsedClassification(classified)) {
                  if (attempt === 0) {
                    attempt += 1
                    intlMaasCache.clear(key)
                    try {
                      credential = await intlMaasCache.get(key, () => mintMaasSession({ accessToken: auth.access }))
                    } catch (error) {
                      releaseOnce()
                      return intlMaasError(intlMintFailure(error))
                    }
                    continue
                  }
                  releaseOnce()
                  return intlSignInLapsed(classified)
                }
                if (classified.category === "rate_limited" || classified.category === "quota") {
                  intlGate.note429(key, classified.retryAfter || 0)
                  if (!(classified.retryAfter > 0)) classified.retryAfter = 60
                }
                if (res.status === 403) intlGate.note403(key)
                releaseOnce()
                return errorResponseFromClassification(classified)
              }

              // 2xx：回显/SSE 规范化 + 超时 + 释放并发槽
              intlGate.noteSuccess(key)
              if (stream) {
                reqTimeout.cleanup()
                let out
                try {
                  out = await rewriteServedModelResponse(res, requestedModel, {
                    aliases,
                    firstByteTimeoutMs: timeouts.firstByteMs,
                    idleTimeoutMs: timeouts.idleMs,
                    timeoutMessage: "QwenWork Intl：MaaS 流式响应超时",
                    onClose: releaseOnce,
                  })
                } catch (error) {
                  releaseOnce()
                  return intlMaasError(intlSendFailure(error, { timedOut: true }))
                }
                if (out === res) releaseOnce()
                return out
              }
              // 非流式：reqTimeout 继续覆盖读取响应体，直到 rewrite 读完才清理。
              try {
                const out = await rewriteServedModelResponse(res, requestedModel, {
                  aliases,
                  firstByteTimeoutMs: timeouts.firstByteMs,
                  idleTimeoutMs: timeouts.idleMs,
                  timeoutMessage: "QwenWork Intl：MaaS 响应超时",
                  onClose: () => {
                    reqTimeout.cleanup()
                    releaseOnce()
                  },
                })
                reqTimeout.cleanup()
                if (out === res) releaseOnce()
                return out
              } catch (error) {
                const timedOut = reqTimeout.isTimedOut() || init?.signal?.aborted === true
                reqTimeout.cleanup()
                releaseOnce()
                return intlMaasError(intlSendFailure(error, { timedOut }))
              }
            }
        }
        // 国内/国际统一由 paced-fetch 做同账号串行 + 最小间隔 + 抖动 + 429/503 冷却；
        // 额度耗尽（balance_insufficient 等）原样透传不冷却。MaaS 与网关共用一条队列。
        return {
          ...inner,
          fetch: pacedFetch({ innerFetch: routeFetch, getAuth, label: "qwenwork-intl" }),
        }
      },
    },
  }
}

// 测试入口；顶层只导出一个插件工厂函数。
export const _internal = {
  PROVIDER,
  PROVIDER_NAME,
  DEFAULT_ATTRIBUTION_ID,
  SITE,
  withModelCapabilities,
  AUTO_CHECKIN_OPTION,
  INTL_PROVIDER,
  INTL_PROVIDER_NAME,
  INTL_CHAT_TIMEOUTS,
  intlAuthKey,
  intlMintFailure,
  intlSendFailure,
  intlMaasError,
  CONSERVATIVE_TTL_MS,
  fetchChatModesCatalog,
}
