// qwenwork-intl 公开模型 id 映射（UI 对齐 marvis / bohr）：
//   · 宿主只看到干净 slug，显示名的字母数字串包含 publicId 的字母数字串，
//     前端不会再把原始上游 id 作为小字露出。
//   · 上游 chat-modes / MaaS 仍认原 key；模型记录里保留 apiId / api.id。
//   · 旧公开 id（上游 key）继续作为请求别名，不列在模型表里。

export const INTL_PUBLIC_MODEL_IDS = Object.freeze({
  "deepseek-flash": Object.freeze({
    publicId: "deepseek-v4.1-flash-1017",
    name: "DeepSeek V4.1 Flash 1017",
    // 目录/上游可能回声的等价显示名（即使 chat-modes 快照还没拿到也能归一）
    aliases: Object.freeze(["DeepSeek-V4.1-Flash", "DeepSeek V4.1 Flash", "DeepSeek Flash"]),
  }),
})

const INTL_PREFIX = "qwenwork-intl/"

export function stripIntlPrefix(model) {
  const text = String(model ?? "").trim()
  return text.startsWith(INTL_PREFIX) ? text.slice(INTL_PREFIX.length).trim() : text
}

export function isIntlMappedModel(model) {
  const bare = stripIntlPrefix(model)
  if (!bare) return false
  if (Object.prototype.hasOwnProperty.call(INTL_PUBLIC_MODEL_IDS, bare)) return true
  return Object.values(INTL_PUBLIC_MODEL_IDS).some((entry) => entry.publicId === bare)
}

export function publicModelIdOf(model) {
  const bare = stripIntlPrefix(model)
  const mapped = INTL_PUBLIC_MODEL_IDS[bare]
  return mapped ? mapped.publicId : bare
}

export function publicDisplayNameOf(model) {
  const bare = stripIntlPrefix(model)
  const upstream = upstreamModelIdOf(bare)
  return INTL_PUBLIC_MODEL_IDS[upstream]?.name ?? ""
}

// 映射模型已知的等价显示名（静态兜底，不依赖 provider.models 先执行）。
export function publicAliasesOf(model) {
  const bare = stripIntlPrefix(model)
  const upstream = upstreamModelIdOf(bare)
  const entry = INTL_PUBLIC_MODEL_IDS[upstream]
  if (!entry) return []
  return [...new Set([entry.name, ...(entry.aliases ?? [])].filter(Boolean))]
}

// 宿主传给 loader 的模型名可能是公开 id、旧别名或上游 api.id（如 deepseek-flash）；
// 回显与对外模型名统一归一为公开 id，未映射的模型原样返回。
export function requestedModelIdFor(model) {
  const raw = String(model ?? "").trim()
  if (!raw) return ""
  const bare = stripIntlPrefix(raw)
  const mapped = Object.prototype.hasOwnProperty.call(INTL_PUBLIC_MODEL_IDS, bare)
    ? INTL_PUBLIC_MODEL_IDS[bare].publicId
    : bare
  return raw.startsWith(INTL_PREFIX) ? INTL_PREFIX + mapped : mapped
}

export function upstreamModelIdOf(model) {
  const bare = stripIntlPrefix(model)
  if (Object.prototype.hasOwnProperty.call(INTL_PUBLIC_MODEL_IDS, bare)) return bare
  for (const [upstream, entry] of Object.entries(INTL_PUBLIC_MODEL_IDS)) {
    if (entry.publicId === bare) return upstream
  }
  return bare
}

// 同一模型的所有公开写法（新公开 id、旧公开 id / 上游 key）；未知 id 原样返回。
export function equivalentModelIds(model) {
  const bare = stripIntlPrefix(model)
  if (!bare) return []
  const upstream = upstreamModelIdOf(bare)
  const entry = INTL_PUBLIC_MODEL_IDS[upstream]
  if (!entry) return [bare]
  return [...new Set([bare, upstream, entry.publicId])]
}
