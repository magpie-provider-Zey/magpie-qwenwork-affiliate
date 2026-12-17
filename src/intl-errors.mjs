// 上游错误分类与中文提示：MaaS 聊天、MaaS mint 与网关失败共用同一套判据。
//
// 规则（与 ERROR-CODES.md §3 词表对齐，code 只能取词表里的值）：
//   · 401 → 401 session_expired（X-Magpie-Sign-In: expired）
//   · 403 → 只有明确登录失效码/登录失效文本，或没有错误 code 时才当登录失效；
//           其余按 风控/内容审核/权限/其它拒绝 分类，不置 expired、不清凭据。
//   · 402 或 balance_insufficient 等 → 额度不足（429 rate_limited，保留 Retry-After）
//   · 404 → 404 model_not_found（模型不可用）
//   · 429 → 429 rate_limited，保留 Retry-After，不空等
//   · 5xx → 504 upstream_timeout（504）/ 503 upstream_unavailable（其余）
//   · 其它 → 400 invalid_request / 502 upstream_error 等
// 所有 message 都带上游状态码与脱敏后的原文，绝不原样返回凭据。
import { redactText, truncateRedacted } from "./redact.mjs"

export const CN_HINT = Object.freeze({
  authExpired: "登录已失效，请重新登录",
  signInRequired: "尚未登录或缺少凭据，请先登录",
  quota: "额度不足或积分已用尽",
  rateLimited: "请求过于频繁，已被上游限流",
  riskBlocked: "上游风控拦截（不是登录失效，未清除凭据）",
  contentFiltered: "上游内容审核拦截（不是登录失效，未清除凭据）",
  permissionDenied: "账号无权使用该模型或接口（不是登录失效）",
  forbidden: "上游拒绝了本次请求（不是登录失效）",
  modelUnavailable: "模型不可用或不存在",
  upstreamUnavailable: "上游服务异常，请稍后重试",
  upstreamTimeout: "上游等待超时",
  invalidRequest: "请求参数被上游拒绝",
  internalError: "插件内部错误",
})

const LOGIN_CODES = new Set(["105", "401", "session_expired", "login_expired", "token_expired", "unauthorized", "invalid_token"])
const LOGIN_TEXT =
  /login expired|session (?:is )?expired|token (?:is )?expired|invalid token|not signed in|sign in again|请重新登录|重新登录|登录(?:态|状态)?(?:已)?(?:过期|失效)|未登录|凭据失效/i
const QUOTA_TEXT =
  /balance[_ -]?insufficient|insufficient[_ -]?(?:balance|quota|credit|credits|funds)|quota[_ -]?(?:exceeded|exhausted)|exceeded your current quota|credit[s]? (?:exhausted|used up)|余额不足|额度不足|积分不足|欠费|用量耗尽/i
const CONTENT_TEXT =
  /content[_ -]?(?:filter|filtered|policy|moderation|violation)|moderation|sensitive|audit[_ -]?(?:failed|blocked)|violat(?:e|ion|ed)|不安全内容|内容(?:过滤|审核|安全|违规)|敏感(?:内容|词)|审核未通过|违规内容/i
const RISK_TEXT =
  /risk[_ -]?(?:control|blocked|detected)?|风控|风险(?:拦截|控制|提示)|banned|account (?:blocked|restricted)|访问受限|拒绝访问/i
const PERMISSION_TEXT =
  /permission[_ -]?(?:denied|error)|access[_ -]?denied|forbidden|\bdenied\b|not[_ -]?allowed|无权限|权限不足|没有权限|禁止访问/i
const MODEL_TEXT =
  /model.*(?:not (?:found|exist|allowed|available|enabled|supported)|unavailable|unknown)|no such model|unknown or disabled model|model_not_found|模型.*(?:不存在|不可用|未开通|未找到|不支持)/i

function headerValue(headers, name) {
  if (!headers) return ""
  if (typeof headers.get === "function") {
    const v = headers.get(name)
    return v === null || v === undefined ? "" : String(v).trim()
  }
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === name.toLowerCase()) return String(headers[key] ?? "").trim()
  }
  return ""
}

export function parseRetryAfter(headers) {
  const raw = headerValue(headers, "retry-after")
  if (!raw) return 0
  if (/^\d+(?:\.\d+)?$/.test(raw)) return Math.max(0, Math.ceil(Number(raw)))
  const at = Date.parse(raw)
  if (!Number.isNaN(at)) return Math.max(0, Math.ceil((at - Date.now()) / 1000))
  return 0
}

export function parseUpstreamError(text) {
  const raw = String(text ?? "").trim()
  let payload = null
  try {
    payload = JSON.parse(raw)
  } catch {}
  const codeCandidates = [
    payload?.error?.code,
    payload?.code,
    payload?.error?.type,
    payload?.data?.code,
  ]
  let code = ""
  for (const c of codeCandidates) {
    if (c === undefined || c === null || c === "") continue
    code = String(c).trim()
    break
  }
  const messageCandidates = [
    payload?.error?.message,
    payload?.message,
    payload?.error?.msg,
    payload?.msg,
    payload?.detail,
    typeof payload?.error === "string" ? payload.error : "",
  ]
  let message = ""
  for (const c of messageCandidates) {
    if (typeof c === "string" && c.trim()) {
      message = c.trim()
      break
    }
  }
  if (!message) message = raw
  return { raw, code, message, payload }
}

export function isLoginExpiredEvidence({ status, code = "", text = "", message = "" } = {}) {
  const c = String(code ?? "").trim()
  if (LOGIN_CODES.has(c)) return true
  const combined = `${String(message ?? "")}\n${String(text ?? "")}`
  if (LOGIN_TEXT.test(combined)) return true
  // 401 永远按登录失效处理（与契约一致）
  return Number(status) === 401
}

function buildHint(kind, upstreamStatus, detail, code) {
  const said = detail ? `：${detail}` : ""
  const codePart = code ? `，code ${code}` : ""
  switch (kind) {
    case "auth_expired":
      return `${CN_HINT.authExpired}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "quota":
      return `${CN_HINT.quota}（上游 HTTP ${upstreamStatus}${codePart}${said}）`
    case "rate_limited":
      return `${CN_HINT.rateLimited}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "content_filtered":
      return `${CN_HINT.contentFiltered}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "risk_blocked":
      return `${CN_HINT.riskBlocked}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "permission_denied":
      return `${CN_HINT.permissionDenied}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "forbidden":
      return `${CN_HINT.forbidden}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "model_unavailable":
      return `${CN_HINT.modelUnavailable}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "upstream_timeout":
      return `${CN_HINT.upstreamTimeout}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "upstream_unavailable":
      return `${CN_HINT.upstreamUnavailable}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "invalid_request":
      return `${CN_HINT.invalidRequest}（HTTP ${upstreamStatus}${codePart}${said}）`
    case "internal_error":
      return `${CN_HINT.internalError}（${detail || "字段缺失"}）`
    default:
      return `上游返回错误（HTTP ${upstreamStatus}${codePart}${said}）`
  }
}

/**
 * 把上游非 2xx 响应分类成统一的错误对象。
 * @returns {{status:number, code:string, category:string, message:string, signIn?:string, retryAfter?:number, upstreamStatus:number, upstreamCode:string}}
 */
export function classifyUpstreamError({ status: rawStatus, text = "", headers, phase = "chat", prefix = "" } = {}) {
  const upstreamStatus = Number(rawStatus) || 0
  const rawText = String(text ?? "")
  const parsed = parseUpstreamError(rawText)
  const code = parsed.code
  const detail = truncateRedacted(parsed.message, 300)
  const retryAfter = parseRetryAfter(headers)
  const wrap = (result) => ({
    upstreamStatus,
    upstreamCode: code,
    ...result,
    message: `${prefix}${result.message}`,
  })
  const categoryOf = (cat) => cat
  void categoryOf

  if (upstreamStatus === 401) {
    return wrap({
      status: 401,
      code: "session_expired",
      category: "auth_expired",
      signIn: "expired",
      message: buildHint("auth_expired", upstreamStatus, detail, code),
    })
  }

  // 402 / balance_insufficient / quota：额度问题。优先于 403 的其它判断。
  if (upstreamStatus === 402 || QUOTA_TEXT.test(`${code} ${rawText}`)) {
    return wrap({
      status: 429,
      code: "rate_limited",
      category: "quota",
      message: buildHint("quota", upstreamStatus, detail, code),
      ...(retryAfter > 0 ? { retryAfter } : {}),
    })
  }

  if (upstreamStatus === 403) {
    if (isLoginExpiredEvidence({ status: upstreamStatus, code, text: rawText, message: parsed.message }) && !CONTENT_TEXT.test(rawText) && !RISK_TEXT.test(rawText) && !PERMISSION_TEXT.test(rawText) && code) {
      return wrap({
        status: 401,
        code: "session_expired",
        category: "auth_expired",
        signIn: "expired",
        message: buildHint("auth_expired", upstreamStatus, detail, code),
      })
    }
    if (CONTENT_TEXT.test(`${code} ${rawText}`)) {
      return wrap({
        status: 403,
        code: "audit_blocked",
        category: "content_filtered",
        message: buildHint("content_filtered", upstreamStatus, detail, code),
      })
    }
    if (RISK_TEXT.test(`${code} ${rawText}`)) {
      return wrap({
        status: 403,
        code: "audit_blocked",
        category: "risk_blocked",
        message: buildHint("risk_blocked", upstreamStatus, detail, code),
      })
    }
    if (PERMISSION_TEXT.test(`${code} ${rawText}`)) {
      return wrap({
        status: 403,
        code: "invalid_request",
        category: "permission_denied",
        message: buildHint("permission_denied", upstreamStatus, detail, code),
      })
    }
    if (isLoginExpiredEvidence({ status: upstreamStatus, code, text: rawText, message: parsed.message })) {
      return wrap({
        status: 401,
        code: "session_expired",
        category: "auth_expired",
        signIn: "expired",
        message: buildHint("auth_expired", upstreamStatus, detail, code),
      })
    }
    // 403 且没有错误 code（空 body / 非 JSON 文本）：沿契约按登录失效处理。
    if (!code) {
      return wrap({
        status: 401,
        code: "session_expired",
        category: "auth_expired",
        signIn: "expired",
        message: buildHint("auth_expired", upstreamStatus, detail, code),
      })
    }
    return wrap({
      status: 403,
      code: "upstream_error",
      category: "forbidden",
      message: buildHint("forbidden", upstreamStatus, detail, code),
    })
  }

  if (upstreamStatus === 404 || MODEL_TEXT.test(`${code} ${rawText}`)) {
    return wrap({
      status: 404,
      code: "model_not_found",
      category: "model_unavailable",
      message: buildHint("model_unavailable", upstreamStatus, detail, code),
    })
  }

  if (upstreamStatus === 429) {
    return wrap({
      status: 429,
      code: "rate_limited",
      category: "rate_limited",
      message: buildHint("rate_limited", upstreamStatus, detail, code),
      ...(retryAfter > 0 ? { retryAfter } : {}),
    })
  }

  if (upstreamStatus >= 500) {
    if (upstreamStatus === 504) {
      return wrap({
        status: 504,
        code: "upstream_timeout",
        category: "upstream_timeout",
        message: buildHint("upstream_timeout", upstreamStatus, detail, code),
      })
    }
    return wrap({
      status: 503,
      code: "upstream_unavailable",
      category: "upstream_unavailable",
      message: buildHint("upstream_unavailable", upstreamStatus, detail, code),
      ...(retryAfter > 0 ? { retryAfter } : {}),
    })
  }

  if (upstreamStatus === 400 || upstreamStatus === 422) {
    return wrap({
      status: 400,
      code: "invalid_request",
      category: "invalid_request",
      message: buildHint("invalid_request", upstreamStatus, detail, code),
    })
  }

  if (upstreamStatus === 409) {
    return wrap({
      status: 409,
      code: "concurrency_conflict",
      category: "concurrency_conflict",
      message: `同账号并发冲突（HTTP 409${code ? `，code ${code}` : ""}${detail ? `：${detail}` : ""}）`,
    })
  }

  return wrap({
    status: 502,
    code: "upstream_error",
    category: "upstream_error",
    message: `上游返回错误（HTTP ${upstreamStatus || "?"}${code ? `，code ${code}` : ""}${detail ? `：${detail}` : ""}）`,
  })
}

export function isAuthLapsedClassification(classified) {
  return classified?.category === "auth_expired"
}

export function errorResponseFromClassification(classified) {
  const status = Number(classified?.status) || 502
  const code = String(classified?.code ?? "upstream_error")
  const message = redactText(String(classified?.message ?? "上游返回错误"))
  const headers = { "Content-Type": "application/json" }
  if (classified?.signIn) headers["X-Magpie-Sign-In"] = classified.signIn
  if (Number(classified?.retryAfter) > 0) headers["Retry-After"] = String(Math.ceil(Number(classified.retryAfter)))
  return new Response(JSON.stringify({ error: { message, type: "qoder_error", code, status } }), { status, headers })
}

export { redactText, truncateRedacted }
