// 请求节流与冷却（MaaS 路径）：
//   · 每账号并发上限 + 全局并发上限
//   · 每账号最小请求间隔（节流）
//   · 429 / 403 风控后账号冷却，冷却期内不发上游
// 参考 marvis-plugin/src/marvis/request-gate.mjs 与 bohr src/sigma.mjs 的冷却/并发结构。

function envNumber(name, fallback) {
  const raw = process.env[name]
  if (raw === undefined || raw === "") return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) return fallback
  return Math.floor(value)
}

export const DEFAULT_MIN_INTERVAL_MS = 250
export const DEFAULT_CONCURRENCY = 2
export const DEFAULT_GLOBAL_CONCURRENCY = 6
export const DEFAULT_COOLDOWN_429_MS = 60_000
export const DEFAULT_COOLDOWN_403_MS = 10 * 60_000
export const DEFAULT_MAX_COOLDOWN_MS = 30 * 60_000

function abortErrorOf(signal) {
  if (signal?.reason) return signal.reason
  try {
    return new DOMException("The operation was aborted.", "AbortError")
  } catch {
    const error = new Error("aborted")
    error.name = "AbortError"
    return error
  }
}

function sleepCancellable(ms, signal, sleep) {
  if (!(ms > 0)) return Promise.resolve()
  if (signal?.aborted) return Promise.reject(abortErrorOf(signal))
  if (sleep !== defaultSleep) return sleep(ms, signal)
  return new Promise((resolve, reject) => {
    let settled = false
    const done = () => {
      if (settled) return
      settled = true
      signal?.removeEventListener?.("abort", onAbort)
      resolve()
    }
    const onAbort = () => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      reject(abortErrorOf(signal))
    }
    const timer = setTimeout(done, ms)
    signal?.addEventListener?.("abort", onAbort, { once: true })
    if (signal?.aborted) onAbort()
  })
}

function defaultSleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

function createSemaphore(limit) {
  let active = 0
  const queue = []
  const acquire = (signal) => {
    if (signal?.aborted) return Promise.reject(abortErrorOf(signal))
    if (active < limit) {
      active += 1
      return Promise.resolve(release)
    }
    return new Promise((resolve, reject) => {
      const waiter = { resolve, reject, signal, onAbort: null }
      waiter.onAbort = () => {
        const index = queue.indexOf(waiter)
        if (index >= 0) queue.splice(index, 1)
        reject(abortErrorOf(signal))
      }
      signal?.addEventListener?.("abort", waiter.onAbort, { once: true })
      queue.push(waiter)
    })
  }
  const release = () => {
    active = Math.max(0, active - 1)
    while (queue.length > 0 && active < limit) {
      const waiter = queue.shift()
      waiter.signal?.removeEventListener?.("abort", waiter.onAbort)
      if (waiter.signal?.aborted) {
        waiter.reject(abortErrorOf(waiter.signal))
        continue
      }
      active += 1
      waiter.resolve(release)
    }
  }
  return { acquire, snapshot: () => ({ active, queued: queue.length, limit }) }
}

export function createRequestGate({
  minIntervalMs = envNumber("QWENWORK_INTL_MIN_INTERVAL_MS", DEFAULT_MIN_INTERVAL_MS),
  concurrency = envNumber("QWENWORK_INTL_CONCURRENCY", DEFAULT_CONCURRENCY),
  globalConcurrency = envNumber("QWENWORK_INTL_GLOBAL_CONCURRENCY", DEFAULT_GLOBAL_CONCURRENCY),
  cooldown429Ms = envNumber("QWENWORK_INTL_COOLDOWN_429_MS", DEFAULT_COOLDOWN_429_MS),
  cooldown403Ms = envNumber("QWENWORK_INTL_COOLDOWN_403_MS", DEFAULT_COOLDOWN_403_MS),
  maxCooldownMs = envNumber("QWENWORK_INTL_MAX_COOLDOWN_MS", DEFAULT_MAX_COOLDOWN_MS),
  now = Date.now,
  sleep = defaultSleep,
} = {}) {
  const perKey = new Map()
  const cooldowns = new Map()
  const globalSem = createSemaphore(Math.max(1, globalConcurrency))

  const stateOf = (key) => {
    let state = perKey.get(key)
    if (!state) {
      state = { sem: createSemaphore(Math.max(1, concurrency)), lastStartAt: -Infinity }
      perKey.set(key, state)
    }
    return state
  }

  const applyCooldown = (key, ms) => {
    if (!(ms > 0)) return 0
    const cap = Math.max(1, maxCooldownMs)
    const duration = Math.min(cap, Math.max(1, Math.floor(ms)))
    const until = Math.max(cooldowns.get(key) ?? 0, now() + duration)
    cooldowns.set(key, until)
    return Math.max(0, until - now())
  }

  return {
    cooldownRemaining(key) {
      const until = cooldowns.get(key) ?? 0
      const left = until - now()
      if (left <= 0) {
        if (cooldowns.has(key)) cooldowns.delete(key)
        return 0
      }
      return left
    },

    note429(key, retryAfterSeconds = 0) {
      const seconds = Number(retryAfterSeconds)
      const ms = Number.isFinite(seconds) && seconds > 0 ? seconds * 1000 : cooldown429Ms
      return applyCooldown(key, ms)
    },

    note403(key) {
      return applyCooldown(key, cooldown403Ms)
    },

    noteSuccess() {},

    /** 等待并占用一个并发槽；返回 release 函数（幂等）。 */
    async acquire(key, signal) {
      const state = stateOf(key)
      const releaseKey = await state.sem.acquire(signal)
      let releaseGlobal
      try {
        releaseGlobal = await globalSem.acquire(signal)
        const wait = Math.max(0, state.lastStartAt + minIntervalMs - now())
        if (wait > 0) await sleepCancellable(wait, signal, sleep)
        state.lastStartAt = now()
      } catch (error) {
        try {
          releaseGlobal?.()
        } catch {}
        releaseKey()
        throw error
      }
      let released = false
      return () => {
        if (released) return
        released = true
        try {
          releaseGlobal()
        } catch {}
        releaseKey()
      }
    },

    reset() {
      perKey.clear()
      cooldowns.clear()
    },

    snapshot(key) {
      const state = key !== undefined ? perKey.get(key) : null
      return {
        minIntervalMs,
        concurrency,
        globalConcurrency,
        cooldown429Ms,
        cooldown403Ms,
        maxCooldownMs,
        perKey: state ? { active: state.sem.snapshot().active, queued: state.sem.snapshot().queued, lastStartAt: state.lastStartAt } : null,
        global: globalSem.snapshot(),
        cooldownUntil: key !== undefined ? cooldowns.get(key) ?? 0 : 0,
      }
    },
  }
}
