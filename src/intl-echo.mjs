// 回显修正与 SSE 规范化（MaaS 与网关共用规则）：
//   · 只把「与请求模型等价」的上游回声（请求 id 本身、去掉 provider 前缀的 id、
//     目录里该模型的已知显示名）改写为请求的 magpie id；其它值原样透传，
//     让真正换模型的结果保持可见。
//   · JSON 与 SSE 都处理 model 字段与 reasoning_content / reasoning 双写。
//   · SSE 按行缓冲，保留 LF / CRLF / 空行；干净结束但缺 [DONE] 时补一行。
//   · 可选首包/空闲超时：超时输出带 status 的 SSE 错误帧并关闭。
// 参考 marvis-plugin/src/pipeline/echo-model.mjs 与 sse.mjs 的结构。

import { equivalentModelIds } from "./intl-model-ids.mjs"

const encoder = new TextEncoder()

function bareIdOf(model) {
  const s = String(model ?? "").trim()
  const slash = s.indexOf("/")
  return slash > 0 ? s.slice(slash + 1) : s
}

/** 若 value 是 requestedModel 的等价回声则返回 requestedModel，否则 null（未知值透传）。 */
export function echoModelFor(value, requestedModel, aliases = []) {
  if (typeof value !== "string") return null
  const v = value.trim()
  const requested = String(requestedModel ?? "").trim()
  if (!v || !requested) return null
  if (v === requested) return requested
  const bareRequested = bareIdOf(requested)
  if (v === bareRequested) return requested
  // 公开 id 与上游 key（旧别名）属于同一等价组：新 id 请求收到 deepseek-flash 回声时回写请求 id。
  const equivalents = new Set(equivalentModelIds(bareRequested))
  if (equivalents.has(bareIdOf(v)) || equivalents.has(v)) return requested
  for (const alias of aliases) {
    if (typeof alias === "string" && alias.trim() && alias.trim() === v) return requested
  }
  return null
}

/** 从 chat-modes 条目取出该模型的所有已知显示名（i18n 各语言 + display_name）。 */
export function displayAliasesOf(mode) {
  const out = new Set()
  if (!mode || typeof mode !== "object") return []
  const names = mode?.i18n?.display_name
  if (names && typeof names === "object") {
    for (const v of Object.values(names)) {
      if (typeof v === "string" && v.trim()) out.add(v.trim())
    }
  }
  for (const key of ["display_name", "displayName", "name"]) {
    const v = mode?.[key]
    if (typeof v === "string" && v.trim()) out.add(v.trim())
  }
  return [...out]
}

export function buildEchoAliases(requestedModel, modes = []) {
  const requested = String(requestedModel ?? "").trim()
  const bare = bareIdOf(requested)
  const equivalents = new Set(equivalentModelIds(bare))
  const aliases = new Set([requested, bare, ...equivalents])
  const slash = requested.indexOf("/")
  if (slash > 0) {
    const prefix = requested.slice(0, slash + 1)
    for (const id of equivalents) aliases.add(prefix + id)
  }
  for (const mode of Array.isArray(modes) ? modes : []) {
    const key = String(mode?.key ?? "").trim()
    if (!key || !equivalents.has(key)) continue
    for (const alias of displayAliasesOf(mode)) aliases.add(alias)
  }
  return [...aliases].filter(Boolean)
}

function dualWriteReasoning(obj) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return false
  let changed = false
  const rc = obj.reasoning_content
  const r = obj.reasoning
  if (typeof rc === "string" && rc && (typeof r !== "string" || !r)) {
    obj.reasoning = rc
    changed = true
  } else if (typeof r === "string" && r && (typeof rc !== "string" || !rc)) {
    obj.reasoning_content = r
    changed = true
  }
  return changed
}

function rewriteMessageContainer(msg) {
  if (!msg || typeof msg !== "object") return false
  return dualWriteReasoning(msg)
}

export function rewriteChatJsonObject(obj, requestedModel, aliases = []) {
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return { changed: false }
  let changed = false
  const echo = echoModelFor(obj.model, requestedModel, aliases)
  if (echo !== null && echo !== obj.model) {
    obj.model = echo
    changed = true
  }
  const choices = Array.isArray(obj.choices) ? obj.choices : []
  for (const choice of choices) {
    if (!choice || typeof choice !== "object") continue
    if (rewriteMessageContainer(choice.delta)) changed = true
    if (rewriteMessageContainer(choice.message)) changed = true
  }
  return { changed }
}

export function rewriteChatJsonText(text, requestedModel, aliases = []) {
  let obj
  try {
    obj = JSON.parse(text)
  } catch {
    return text
  }
  const { changed } = rewriteChatJsonObject(obj, requestedModel, aliases)
  return changed ? JSON.stringify(obj) : text
}

export function rewriteSseDataLine(line, requestedModel, aliases = []) {
  if (!line.startsWith("data:")) return line
  const match = /^(data:[ \t]?)(.*)$/.exec(line)
  if (!match) return line
  const prefix = match[1]
  const payload = match[2]
  if (!payload || payload.trim() === "[DONE]") return line
  let obj
  try {
    obj = JSON.parse(payload)
  } catch {
    return line
  }
  const { changed } = rewriteChatJsonObject(obj, requestedModel, aliases)
  return changed ? prefix + JSON.stringify(obj) : line
}

/**
 * 逐行改写 SSE 流：保留 LF/CRLF/空行；缺 [DONE] 时在干净结束时补一行；
 * 可选 firstByteTimeoutMs / idleTimeoutMs，超时输出带 status 的错误帧并关闭。
 */
export function rewriteSseStream(body, { requestedModel, aliases = [], ensureDone = true, firstByteTimeoutMs = 0, idleTimeoutMs = 0, timeoutMessage = "上游流式响应超时", onClose = null } = {}) {
  const decoder = new TextDecoder()
  const reader = body.getReader()
  let buffer = ""
  let sawDone = false
  let sawAny = false
  let closed = false
  let finished = false
  let lastEndedNewline = true

  const finish = () => {
    if (finished) return
    finished = true
    try {
      onClose?.()
    } catch {}
  }
  const stopReader = async (reason) => {
    closed = true
    try {
      await reader.cancel(reason)
    } catch {}
  }
  const timeoutFrame = () => {
    const payload = {
      error: {
        message: timeoutMessage,
        type: "upstream_error",
        code: "upstream_timeout",
        status: 504,
      },
    }
    return `data: ${JSON.stringify(payload)}\n\n`
  }

  return new ReadableStream({
    async pull(controller) {
      if (closed) return
      try {
        while (!closed) {
          const nl = buffer.indexOf("\n")
          if (nl >= 0) {
            const raw = buffer.slice(0, nl)
            buffer = buffer.slice(nl + 1)
            const cr = raw.endsWith("\r")
            const line = cr ? raw.slice(0, -1) : raw
            const ending = cr ? "\r\n" : "\n"
            lastEndedNewline = true
            if (/^data:\s*\[DONE\]\s*$/i.test(line.trim())) sawDone = true
            const transformed = rewriteSseDataLine(line, requestedModel, aliases)
            controller.enqueue(encoder.encode(transformed + ending))
            sawAny = true
            if (sawDone) {
              await stopReader()
              controller.close()
              finish()
              return
            }
            continue
          }
          const timeout = sawAny ? idleTimeoutMs : firstByteTimeoutMs
          let result
          if (timeout > 0) {
            let timer = null
            let timedOut = false
            const timerPromise = new Promise((resolve) => {
              timer = setTimeout(() => {
                timedOut = true
                resolve({ timedOut: true })
              }, timeout)
            })
            try {
              result = await Promise.race([
                reader.read().then((r) => ({ r })),
                timerPromise,
              ])
            } finally {
              if (timer) clearTimeout(timer)
            }
            if (timedOut) {
              controller.enqueue(encoder.encode(timeoutFrame()))
              await stopReader()
              controller.close()
              finish()
              return
            }
            result = result.r
          } else {
            result = await reader.read()
          }
          const { done, value } = result
          if (done) {
            buffer += decoder.decode()
            if (buffer) {
              const cr = buffer.endsWith("\r")
              const line = cr ? buffer.slice(0, -1) : buffer
              lastEndedNewline = false
              if (/^data:\s*\[DONE\]\s*$/i.test(line.trim())) sawDone = true
              const transformed = rewriteSseDataLine(line, requestedModel, aliases)
              controller.enqueue(encoder.encode(transformed))
              buffer = ""
              sawAny = true
            }
            if (ensureDone && !sawDone) {
              const prefix = lastEndedNewline ? "" : "\n"
              controller.enqueue(encoder.encode(`${prefix}data: [DONE]\n\n`))
            }
            closed = true
            controller.close()
            finish()
            return
          }
          buffer += decoder.decode(value, { stream: true })
        }
      } catch (error) {
        closed = true
        finish()
        try {
          await reader.cancel(error)
        } catch {}
        try {
          controller.error(error)
        } catch {}
      }
    },
    cancel(reason) {
      closed = true
      finish()
      return reader.cancel(reason)
    },
  })
}

/**
 * 仅对 200 且 content-type 为 JSON 或 text/event-stream 的响应做回显/SSE 规范化。
 * 其它状态与类型原样返回（不碰 body）。改写后删除 content-length / content-encoding。
 */
export async function rewriteServedModelResponse(res, requestedModel, { aliases = [], ensureDone = true, firstByteTimeoutMs = 0, idleTimeoutMs = 0, timeoutMessage, onClose = null } = {}) {
  if (!res || res.status !== 200 || !res.body) return res
  const contentType = String(res.headers.get("content-type") ?? "").toLowerCase()
  const isSse = /text\/event-stream/.test(contentType)
  const isJson = !isSse && /json/.test(contentType)
  if (!isSse && !isJson) return res

  const headers = new Headers(res.headers)
  headers.delete("content-length")
  headers.delete("content-encoding")

  if (isSse) {
    const stream = rewriteSseStream(res.body, {
      requestedModel,
      aliases,
      ensureDone,
      firstByteTimeoutMs,
      idleTimeoutMs,
      ...(timeoutMessage ? { timeoutMessage } : {}),
      onClose,
    })
    return new Response(stream, { status: res.status, statusText: res.statusText, headers })
  }

  let text
  try {
    text = await res.text()
  } catch (error) {
    try {
      onClose?.()
    } catch {}
    throw error
  }
  const next = rewriteChatJsonText(text, requestedModel, aliases)
  try {
    onClose?.()
  } catch {}
  return new Response(next, { status: res.status, statusText: res.statusText, headers })
}

export const _internal = { bareIdOf, dualWriteReasoning }
