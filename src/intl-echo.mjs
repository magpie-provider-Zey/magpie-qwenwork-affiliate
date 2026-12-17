// 回显修正与 SSE 规范化（MaaS 与网关共用规则）：
//   · 只把「与请求模型等价」的上游回声（请求 id 本身、去掉 provider 前缀的 id、
//     目录里该模型的已知显示名）改写为请求的 magpie id；其它值原样透传，
//     让真正换模型的结果保持可见。
//   · JSON 与 SSE 都处理 model 字段与 reasoning_content / reasoning 双写。
//   · SSE 按行缓冲，保留 LF / CRLF / 空行；干净结束但缺 [DONE] 时补一行。
//   · 可选首包/空闲超时：超时输出带 status 的 SSE 错误帧并关闭。
// 参考 marvis-plugin/src/pipeline/echo-model.mjs 与 sse.mjs 的结构。

import { equivalentModelIds, publicAliasesOf } from "./intl-model-ids.mjs"
import { qwenworkModelAliases } from "./model-normalize.mjs"

const encoder = new TextEncoder()

function bareIdOf(model) {
  const s = String(model ?? "").trim()
  const slash = s.indexOf("/")
  return slash > 0 ? s.slice(slash + 1) : s
}

const normId = (value) => String(value ?? "").toLowerCase().replace(/[^a-z0-9]/g, "")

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
  const equivalents = equivalentModelIds(bareRequested)
  const known = new Set([requested, bareRequested, ...equivalents, ...publicAliasesOf(bareRequested)])
  for (const id of [...equivalents, ...publicAliasesOf(bareRequested)]) {
    for (const alias of qwenworkModelAliases(id)) known.add(alias)
  }
  for (const alias of aliases) {
    if (typeof alias === "string" && alias.trim()) known.add(alias.trim())
  }
  const slash = requested.indexOf("/")
  if (slash > 0) {
    const prefix = requested.slice(0, slash + 1)
    for (const k of [...known]) if (k && !k.startsWith(prefix)) known.add(prefix + k)
  }
  const vb = bareIdOf(v)
  for (const k of known) if (k === v || k === vb) return requested
  // 大小写 / 标点差异的等价回声（如 GLM-5.3 vs glm-5.3、DeepSeek-V4.1-Flash）
  const nv = normId(v)
  const nvb = normId(vb)
  if (nv) {
    for (const k of known) {
      const nk = normId(k)
      if (nk && (nk === nv || nk === nvb)) return requested
    }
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
  const staticAliases = publicAliasesOf(bare)
  const aliases = new Set([requested, bare, ...equivalents, ...staticAliases])
  for (const id of [...equivalents, ...staticAliases]) {
    for (const alias of qwenworkModelAliases(id)) aliases.add(alias)
  }
  const slash = requested.indexOf("/")
  if (slash > 0) {
    const prefix = requested.slice(0, slash + 1)
    for (const id of [...aliases]) if (id && !id.startsWith(prefix)) aliases.add(prefix + id)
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

// 缺 content-type 的 200 嗅探：只有 `data:` 行携带可解析 JSON 或 [DONE] 才算 SSE；
// 纯文本里恰好以 `data:` 开头的行（日志、说明文字等）不能当 SSE。
export function looksLikeSseText(text) {
  for (const raw of String(text ?? "").split(/\r?\n/)) {
    const line = raw.trimStart()
    if (!line.startsWith("data:")) continue
    const payload = line.slice(5).trim()
    if (!payload) continue
    if (/^\[DONE\]$/i.test(payload)) return true
    try {
      JSON.parse(payload)
      return true
    } catch {}
  }
  return false
}

/** 已读入内存的 SSE 文本改写（缺 content-type 的 200 兜底用）。 */
export function rewriteSseText(text, requestedModel, aliases = [], ensureDone = true) {
  const source = String(text ?? "")
  const lines = source.split("\n")
  let sawDone = false
  const out = lines.map((line) => {
    const cr = line.endsWith("\r")
    const body = cr ? line.slice(0, -1) : line
    if (/^data:\s*\[DONE\]\s*$/i.test(body.trim())) sawDone = true
    const next = rewriteSseDataLine(body, requestedModel, aliases)
    return next + (cr ? "\r" : "")
  })
  let joined = out.join("\n")
  if (ensureDone && !sawDone) {
    if (joined && !joined.endsWith("\n")) joined += "\n"
    joined += "data: [DONE]\n\n"
  }
  return joined
}

function timeoutErrorOf(message) {
  const error = new Error(String(message ?? "上游响应嗅探超时"))
  error.name = "TimeoutError"
  return error
}

// 读取整段文本但遵守首包/空闲超时（缺 content-type 的 200 嗅探用）；超时抛 TimeoutError。
async function readBodyTextWithTimeouts(stream, { firstByteTimeoutMs = 0, idleTimeoutMs = 0, timeoutMessage } = {}) {
  if (!stream) return ""
  const reader = stream.getReader()
  const decoder = new TextDecoder()
  let text = ""
  let sawAny = false
  try {
    while (true) {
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
          result = await Promise.race([reader.read().then((r) => ({ r })), timerPromise])
        } finally {
          if (timer) clearTimeout(timer)
        }
        if (timedOut) {
          // 不等待 cancel：上游 stream 可能还在挂起，等待会再次卡死。
          try {
            reader.cancel(timeoutErrorOf(timeoutMessage)).catch(() => {})
          } catch {}
          throw timeoutErrorOf(timeoutMessage)
        }
        result = result.r
      } else {
        result = await reader.read()
      }
      const { done, value } = result
      if (done) {
        text += decoder.decode()
        return text
      }
      text += decoder.decode(value, { stream: true })
      sawAny = true
    }
  } catch (error) {
    try {
      reader.cancel(error).catch(() => {})
    } catch {}
    throw error
  }
}

/**
 * 对 200 响应做回显/SSE 规范化：
 *   · content-type 为 text/event-stream 走流式改写；为 JSON 走整体改写；
 *   · content-type 缺失或不是 JSON/SSE 时先 clone 嗅探（受首包/空闲超时约束），
 *     确实是 JSON/SSE 才改写并补上正确 content-type，否则原样返回原响应（不碰 body）。
 * 其它状态原样返回。改写后删除 content-length / content-encoding。
 */
export async function rewriteServedModelResponse(res, requestedModel, { aliases = [], ensureDone = true, firstByteTimeoutMs = 0, idleTimeoutMs = 0, timeoutMessage, onClose = null } = {}) {
  if (!res || res.status !== 200 || !res.body) return res
  const contentType = String(res.headers.get("content-type") ?? "").toLowerCase()
  const isSse = /text\/event-stream/.test(contentType)
  const isJson = !isSse && /json/.test(contentType)
  if (!isSse && !isJson) {
    let sniffed = null
    try {
      const source = res.clone()
      if (!source.body) return res
      sniffed = await readBodyTextWithTimeouts(source.body, { firstByteTimeoutMs, idleTimeoutMs, timeoutMessage })
    } catch (error) {
      if (error?.name === "TimeoutError" || error?.name === "AbortError") {
        try {
          res.body.cancel(error).catch(() => {})
        } catch {}
        try {
          onClose?.()
        } catch {}
        throw error
      }
      return res
    }
    if (!sniffed) return res
    let obj = null
    try {
      obj = JSON.parse(sniffed)
    } catch {}
    const looksSse = !obj && looksLikeSseText(sniffed)
    if (!obj && !looksSse) return res
    const headers = new Headers(res.headers)
    headers.delete("content-length")
    headers.delete("content-encoding")
    let next = sniffed
    if (obj && typeof obj === "object" && !Array.isArray(obj)) {
      const { changed } = rewriteChatJsonObject(obj, requestedModel, aliases)
      if (!changed) return res
      next = JSON.stringify(obj)
      headers.set("content-type", "application/json")
    } else if (looksSse) {
      next = rewriteSseText(sniffed, requestedModel, aliases, ensureDone)
      if (next === sniffed) return res
      headers.set("content-type", "text/event-stream")
    } else {
      return res
    }
    try {
      await res.body.cancel()
    } catch {}
    try {
      onClose?.()
    } catch {}
    return new Response(next, { status: res.status, statusText: res.statusText, headers })
  }

  const headers = new Headers(res.headers)
  headers.delete("content-length")
  headers.delete("content-encoding")

  if (isSse) {
    if (!/^text\/event-stream/i.test(String(headers.get("content-type") ?? ""))) headers.set("content-type", "text/event-stream")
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
    text = firstByteTimeoutMs > 0 || idleTimeoutMs > 0
      ? await readBodyTextWithTimeouts(res.body, { firstByteTimeoutMs, idleTimeoutMs, timeoutMessage })
      : await res.text()
  } catch (error) {
    try {
      onClose?.()
    } catch {}
    throw error
  }
  if (!/^application\/json(?:\s*;|$)/i.test(String(headers.get("content-type") ?? ""))) headers.set("content-type", "application/json")
  const next = rewriteChatJsonText(text, requestedModel, aliases)
  try {
    onClose?.()
  } catch {}
  return new Response(next, { status: res.status, statusText: res.statusText, headers })
}

export const _internal = { bareIdOf, dualWriteReasoning }
