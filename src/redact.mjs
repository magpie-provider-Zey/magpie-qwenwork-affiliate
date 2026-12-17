// 脱敏：错误消息、日志、截断的上游原文在离开插件前统一过这里。
// 参照 marvis-plugin/src/infra/redact.mjs 的模式集，并按 QwenWork 的字段补齐。

const PATTERNS = [
  // Authorization: Bearer <token>
  [/\b(Bearer\s+)[A-Za-z0-9._~+/=-]{6,}/gi, "$1[REDACTED]"],
  // Authorization: <scheme> <token> / Cookie: ...
  [/\b(Authorization|Cookie|Set-Cookie)(\s*[:=]\s*)[^\r\n,;}"']+/gi, "$1$2[REDACTED]"],
  // JWT（QwenWork access_token / MaaS access_token / device token）
  [/\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, "[REDACTED_JWT]"],
  // JSON / query 风格凭据字段
  [
    /("?(?:access[_-]?token|refresh[_-]?token|accessToken|refreshToken|deviceToken|deviceChat|id_token|session_token|api[_-]?key|apikey|secret|password|passwd|uskey|openid|pt[-_][A-Za-z0-9_-]+)"?\s*[:=]\s*"?)[^"\s,;}]+/gi,
    "$1[REDACTED]",
  ],
  [/\b(?:sk|key|cpa|cpk|pt)-[A-Za-z0-9_-]{12,}\b/g, "[REDACTED]"],
  // X-Magpie / X-QwenWork 里的 key 类头值
  [/\b(X-(?:Api-Key|QwenWork-Token|Magpie-Key))(\s*[:=]\s*)[^\s,;}"']+/gi, "$1$2[REDACTED]"],
]

export function redactText(value) {
  let text = typeof value === "string" ? value : String(value ?? "")
  for (const [pattern, replacement] of PATTERNS) text = text.replace(pattern, replacement)
  return text
}

export function truncateRedacted(value, max = 300) {
  const cleaned = redactText(value).replace(/\s+/g, " ").trim()
  if (!(max > 0) || cleaned.length <= max) return cleaned
  return cleaned.slice(0, max) + "…"
}

export function redactHeaders(headers = {}) {
  const entries =
    headers && typeof headers.forEach === "function" && !Array.isArray(headers)
      ? (() => {
          const list = []
          headers.forEach((value, key) => list.push([key, value]))
          return list
        })()
      : Array.isArray(headers)
        ? headers
        : Object.entries(headers ?? {})
  const out = {}
  for (const [key, value] of entries) {
    const name = String(key)
    out[name] = /authorization|token|openid|uskey|api[-_]?key|cookie|secret|password|signature/i.test(name)
      ? "[REDACTED]"
      : redactText(value)
  }
  return out
}
