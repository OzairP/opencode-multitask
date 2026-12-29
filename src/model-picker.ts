import type { ModelInfo } from "@opencode/client"

export const modelKey = (model: ModelInfo) => `${model.providerID}/${model.id}`
export const workerModel = (model: ModelInfo) => model.enabled && model.capabilities.tools && (!model.type || model.type === "chat")

// Task-fit suggestions, not measured rankings. Compare versions only within a family.
const roles = [
  ["Bounded retrieval and extraction", [/^gpt-.*-(luna|mini|nano)$/, /^claude-haiku-/, /^gemini-.*-flash$/, /^gemini-.*-flash-lite$/]],
  ["Implementation and interpretation", [/^gpt-.*-sol$/, /^claude-sonnet-/]],
  ["Complex reasoning and synthesis", [/^gpt-.*-astra$/, /^claude-opus-/]],
  ["Other families", [/^gpt-[\d.]+$/, /^gemini-[\d.]+-argon$/, /^gemini-[\d.]+-carbon$/, /^claude-mythos-/, /^claude-fable-/]],
] as const

export function modelExamples(models: ModelInfo[]) {
  const leaf = (model: ModelInfo) => model.id.split("/").at(-1)!
  const version = (model: ModelInfo) => leaf(model).match(/\d+(?:[.-]\d+)*/)?.[0].replaceAll("-", ".") ?? ""
  const order = new Intl.Collator("en", { numeric: true })
  const available = rankedModels(models, {}).filter(model =>
    !/-(cyber|healthcare|law|low|medium|high|xhigh|max)(-|$)/.test(leaf(model)))
  const lines: string[] = []
  const used = new Set<string>()
  function add(role: string, picks: ModelInfo[]) {
    if (!picks.length) return
    lines.push(`${role}:`)
    for (const model of picks) {
      const variants = model.variants.map(v => v.id).join(", ")
      lines.push(variants ? `${modelKey(model)} (${variants})` : modelKey(model))
    }
  }
  for (const [role, families] of roles) {
    const picks: ModelInfo[] = []
    for (const family of families) {
      const candidates = available.filter(model => family.test(leaf(model)))
      for (const model of candidates) used.add(leaf(model))
      const latest = candidates.sort((a, b) => order.compare(version(b), version(a)))[0]
      if (latest) picks.push(latest)
    }
    add(role, picks)
  }
  const others = available.filter(model => {
    if (used.has(leaf(model))) return false
    used.add(leaf(model))
    return true
  })
  add("Additional examples", others.slice(0, lines.length ? 3 : 6))
  return lines.join("\n")
}

// Each pick adds one point; its contribution halves every seven days.
export type ModelHistory = Record<string, { score: number; updated: number }>
function score(history: ModelHistory, key: string, now: number) {
  const last = history[key]
  return last ? last.score * 0.5 ** (Math.max(0, now - last.updated) / (7 * 86_400_000)) : 0
}

export function recordPick(history: ModelHistory, key: string, now = Date.now()) {
  history[key] = { score: score(history, key, now) + 1, updated: now }
}

export function rankedModels(models: ModelInfo[], history: ModelHistory, now = Date.now()) {
  return models.filter((model) => workerModel(model) && model.status !== "deprecated").sort((a, b) =>
    score(history, modelKey(b), now) - score(history, modelKey(a), now) ||
    b.time.released - a.time.released || modelKey(a).localeCompare(modelKey(b)))
}
