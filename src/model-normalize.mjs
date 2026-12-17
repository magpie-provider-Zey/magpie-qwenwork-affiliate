// 模型元数据归一：上下文 limit、上下文 K tag、输出上限、账号可用性与显示名。
//
// 规则对齐 Magpie 前端（app.js）：
//   · ctxShort(n)：n >= 1e6 时显示 n/1e6 + "M"，1,048,576 会被渲染成 "1.0M"；
//     所以真实上下文 >= 1,000,000 的模型统一写 1,000,000，前端显示 "1M"。
//   · contextTag 只给 >= 1e6 的模型画上下文徽章；< 1e6 前端不画，
//     需要插件用模型 tag 写明确的 K 值：Math.round(context/1000)+"K"。
//   · tag 最多 16 字；已有非上下文 tag 时合并为 "500K · 原tag"（或更紧凑的等价形式），
//     满 1M 时清掉上下文 K tag，但保留原有非上下文 tag。
//   · 输出上限只在上游给出正数（max_output_tokens / max_tokens）时写 limit.output，不猜。

export const CONTEXT_FULL = 1_000_000
export const MODEL_TAG_MAX = 16

const positiveInt = (value) => {
  const n = Number(value)
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
}

export function normalizeContext(context) {
  const n = positiveInt(context)
  if (!n) return 0
  return n >= CONTEXT_FULL ? CONTEXT_FULL : n
}

export function contextTagFor(context) {
  const n = positiveInt(context)
  if (!n || n >= CONTEXT_FULL) return ""
  return `${Math.round(n / 1000)}K`
}

export function modelOutputOf(raw) {
  for (const key of ["max_output_tokens", "maxOutputTokens", "max_tokens", "maxTokens"]) {
    const n = positiveInt(raw?.[key])
    if (n) return n
  }
  return 0
}

const CONTEXT_SEGMENT = /^(?:上下文\s*[·:：-]?\s*)?(?:\d+(?:\.\d+)?[KM])$/i
const CONTEXT_WORD = /^上下文$/

function tagParts(tag) {
  return String(tag ?? "")
    .split(/\s*[·|｜]\s*|\s+\/\s+/)
    .map((part) => part.trim())
    .filter(Boolean)
}

function isContextPart(part) {
  return CONTEXT_WORD.test(part) || CONTEXT_SEGMENT.test(part)
}

const LEADING_CONTEXT = /^(?:上下文\s*[·:：-]?\s*|\d+(?:\.\d+)?[KM]\s+)(.+)$/i

function stripContextFromPart(part) {
  if (isContextPart(part)) return ""
  const match = LEADING_CONTEXT.exec(part)
  return match ? match[1].trim() : part
}

export function stripContextTag(tag) {
  const parts = []
  for (const part of tagParts(tag).map(stripContextFromPart).filter(Boolean)) {
    if (!parts.some((existing) => existing.toLowerCase() === part.toLowerCase())) parts.push(part)
  }
  return parts.join(" · ")
}

// 按 code point 截断，避免把代理对（emoji 等）切成孤立代理。
const tagCodePoints = (value) => Array.from(String(value ?? ""))
const tagLength = (value) => tagCodePoints(value).length
const truncateTag = (value, max) => {
  const source = String(value ?? "")
  const chars = tagCodePoints(source)
  if (chars.length <= max) return source
  return chars.slice(0, Math.max(0, max)).join("")
}

export function composeModelTag(context, existingTag) {
  const ctxTag = contextTagFor(context)
  const kept = stripContextTag(existingTag)
  if (!ctxTag) return truncateTag(kept, MODEL_TAG_MAX).trim()
  if (!kept) return truncateTag(ctxTag, MODEL_TAG_MAX)
  if (kept.toLowerCase().includes(ctxTag.toLowerCase())) return truncateTag(kept, MODEL_TAG_MAX)
  for (const sep of [" · ", "·", " "]) {
    const merged = `${ctxTag}${sep}${kept}`
    if (tagLength(merged) <= MODEL_TAG_MAX) return merged
  }
  const room = MODEL_TAG_MAX - tagLength(ctxTag) - 3
  if (room > 0) return `${ctxTag} · ${truncateTag(kept, room).trim()}`
  return truncateTag(ctxTag, MODEL_TAG_MAX)
}

export function normalizeModelLimit({ context, output, tag } = {}) {
  const realContext = positiveInt(context)
  const limitContext = normalizeContext(realContext)
  const out = positiveInt(output)
  // 未知上下文（0 / 缺失）不写 limit.context，避免前端把它当成 0 上下文模型。
  const limit = { ...(limitContext > 0 ? { context: limitContext } : {}), ...(out > 0 ? { output: out } : {}) }
  return { limit, tag: composeModelTag(realContext, tag) }
}

// ---- 账号可用性过滤 -----------------------------------------------------------
//
// 上游目录可能带 enable / visible / available / allowed / status 等字段；
// 只按明确否定值过滤，字段缺失时保持可用（不猜）。过滤结果为空时由调用方回退完整目录。

const FALSE_FLAGS = [
  "enable", "enabled", "visible", "is_visible", "isVisible", "available", "is_available", "isAvailable",
  "allowed", "is_allowed", "isAllowed", "accessible", "is_accessible", "isAccessible",
  "authorized", "is_authorized", "isAuthorized", "permitted", "is_permitted", "isPermitted",
  "usable", "is_usable", "isUsable", "active", "is_active", "isActive",
  "can_use", "canUse", "can_access", "canAccess", "has_access", "hasAccess",
  "has_permission", "hasPermission", "entitled", "is_entitled", "isEntitled", "granted", "is_granted",
]

const TRUE_FLAGS = [
  "disabled", "disable", "is_disabled", "isDisabled", "hidden", "is_hidden", "isHidden",
  "off", "blocked", "is_blocked", "isBlocked", "forbidden", "denied", "locked", "is_locked",
  "unavailable", "is_unavailable", "isUnavailable", "requires_upgrade", "requiresUpgrade",
  "needs_upgrade", "needsUpgrade", "vip_only", "vipOnly", "premium_only", "premiumOnly",
  "members_only", "membersOnly", "subscription_required", "subscriptionRequired",
]

const UNAVAILABLE_STATUS = new Set([
  "disabled", "disable", "unavailable", "off", "offline", "hidden", "forbidden",
  "denied", "blocked", "locked", "inactive", "suspended", "banned", "coming_soon",
  "pending", "not_available", "no_access",
])

const UNAVAILABLE_VISIBILITY = new Set(["hidden", "private", "internal", "disabled", "unavailable"])

const DENIED_TEXT = /^(denied|forbidden|none|disabled|unavailable|blocked|false|no|0)$/i

const lowerFieldMap = (obj) => {
  const map = new Map()
  if (!obj || typeof obj !== "object") return map
  for (const [key, value] of Object.entries(obj)) map.set(key.toLowerCase(), value)
  return map
}

const isExplicitFalse = (value) => {
  if (value === false || value === 0) return true
  return typeof value === "string" && /^(false|0|no|off|disabled|denied|none)$/i.test(value.trim())
}
const isExplicitTrue = (value) => {
  if (value === true || value === 1) return true
  return typeof value === "string" && /^(true|1|yes|on)$/i.test(value.trim())
}

const deniedByNested = (value) => {
  if (isExplicitFalse(value)) return true
  if (typeof value === "string" && DENIED_TEXT.test(value.trim())) return true
  if (!value || typeof value !== "object" || Array.isArray(value)) return false
  const fields = lowerFieldMap(value)
  for (const key of ["allowed", "available", "enabled", "enable", "visible", "granted", "entitled", "permitted", "ok", "access", "hasaccess", "haspermission", "has_access", "has_permission"]) {
    if (fields.has(key) && isExplicitFalse(fields.get(key))) return true
  }
  for (const key of ["hidden", "disabled", "denied", "blocked", "forbidden", "unavailable"]) {
    if (fields.has(key) && isExplicitTrue(fields.get(key))) return true
  }
  return false
}

export function planNameOf(value) {
  if (typeof value === "string") return value.trim()
  if (value && typeof value === "object" && !Array.isArray(value)) {
    for (const key of ["name", "plan_name", "planName", "title", "code", "id"]) {
      const v = value[key]
      if (typeof v === "string" && v.trim()) return v.trim()
    }
  }
  return ""
}

export function isModelAvailable(raw, { plan = "" } = {}) {
  if (!raw || typeof raw !== "object") return false
  const fields = lowerFieldMap(raw)
  for (const flag of FALSE_FLAGS) {
    const key = flag.toLowerCase()
    if (fields.has(key) && isExplicitFalse(fields.get(key))) return false
  }
  for (const flag of TRUE_FLAGS) {
    const key = flag.toLowerCase()
    if (fields.has(key) && isExplicitTrue(fields.get(key))) return false
  }
  const status = String(fields.get("status") ?? fields.get("state") ?? "").trim().toLowerCase()
  if (status && UNAVAILABLE_STATUS.has(status)) return false
  const visibility = String(fields.get("visibility") ?? fields.get("visible_state") ?? fields.get("visiblestate") ?? "").trim().toLowerCase()
  if (visibility && UNAVAILABLE_VISIBILITY.has(visibility)) return false
  // 嵌套对象：presentation.visible === false（以及 access / permission / entitlement 等）。
  for (const key of ["presentation", "access", "permission", "permissions", "entitlement", "entitlements", "auth", "authorization"]) {
    if (fields.has(key) && deniedByNested(fields.get(key))) return false
  }
  const current = planNameOf(plan).toLowerCase()
  const rawAllowed = fields.get("allowed_plans") ?? fields.get("allowedplans") ?? fields.get("plans") ?? fields.get("available_plans") ?? fields.get("availableplans")
  let allowed = []
  if (Array.isArray(rawAllowed)) {
    allowed = rawAllowed.map((item) => planNameOf(item)).filter(Boolean)
  } else if (rawAllowed !== undefined && rawAllowed !== null) {
    const single = planNameOf(rawAllowed)
    if (single) allowed = [single]
  }
  // plans / allowed_plans 白名单在拿不到 plan 时也保守判不可用（与 required_plan 一致）。
  if (allowed.length && (!current || !allowed.some((item) => item.toLowerCase() === current))) return false
  // required_plan 但拿不到 plan 时保守判不可用（等拿到账号套餐后再放行）。
  for (const key of ["required_plan", "requiredplan", "min_plan", "minplan", "plan_required", "planrequired"]) {
    if (!fields.has(key)) continue
    const requiredRaw = fields.get(key)
    const requiredList = Array.isArray(requiredRaw) ? requiredRaw.map((item) => planNameOf(item)).filter(Boolean) : [planNameOf(requiredRaw)].filter(Boolean)
    if (!requiredList.length) continue
    if (!current || !requiredList.some((required) => required.toLowerCase() === current)) return false
  }
  return true
}

export function availabilityOf(items, { plan = "" } = {}) {
  const list = Array.isArray(items) ? items : []
  const available = []
  const unavailable = []
  for (const item of list) {
    if (!item || typeof item !== "object") continue
    if (isModelAvailable(item, { plan })) available.push(item)
    else unavailable.push(item)
  }
  return { available, unavailable }
}

export function filterAvailable(items, { plan = "" } = {}) {
  const list = Array.isArray(items) ? items : []
  const { available } = availabilityOf(list, { plan })
  return available.length ? available : list
}

export function planOfAccount(account) {
  for (const value of [account?.plan, account?.planName, account?.plan_name, account?.billing?.plan]) {
    const name = planNameOf(value)
    if (name) return name
  }
  return ""
}

// ---- 显示名 -------------------------------------------------------------------
//
// Magpie 的 rawId() 会在显示名的字母数字串不包含模型 id 时把 id 小字露在名称旁。
// 已知 QwenWork 逻辑档给固定显示名（字母数字串包含公开 id，且同 provider 不重名）；
// 其它模型按同一规则在原名后补 id。

const alnum = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")

export const QWENWORK_DISPLAY_NAMES = Object.freeze({
  "qwork-advanced": Object.freeze({ name: "Pro · qwork-advanced", aliases: Object.freeze(["Pro"]) }),
  "qwork-auto": Object.freeze({ name: "Standard｜Qwen3.8-Flash · qwork-auto", aliases: Object.freeze(["Standard｜Qwen3.8-Flash", "Standard"]) }),
  "qwork-ultimate": Object.freeze({ name: "Flagship · qwork-ultimate", aliases: Object.freeze(["Flagship"]) }),
  flash: Object.freeze({ name: "标准 · Flash", aliases: Object.freeze(["标准"]) }),
  pro: Object.freeze({ name: "高级 · Pro", aliases: Object.freeze(["高级"]) }),
  "qwen3.8-max-preview": Object.freeze({ name: "Qwen3.8-Max Preview", aliases: Object.freeze(["Qwen3.8-Max"]) }),
})

export function displayNameFor(modelId, name) {
  const id = String(modelId ?? "").trim()
  const given = String(name ?? "").trim()
  if (!id) return given
  if (given && alnum(given).includes(alnum(id))) return given
  if (!given || given === id) return id
  return `${given} · ${id}`
}

export function qwenworkModelName(modelId, fallback) {
  const id = String(modelId ?? "").trim()
  const override = QWENWORK_DISPLAY_NAMES[id]
  if (override) return override.name
  return displayNameFor(id, fallback)
}

export function qwenworkModelAliases(modelId) {
  const override = QWENWORK_DISPLAY_NAMES[String(modelId ?? "").trim()]
  return override ? [...override.aliases] : []
}

const QWENWORK_SITE_IDS = new Set(["qwenwork", "qwenwork-affiliate", "qwenwork-intl", "qwenwork-enterprise"])

export function isQwenWorkSite(site) {
  return QWENWORK_SITE_IDS.has(String(site?.id ?? ""))
}
