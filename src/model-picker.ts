import type { ModelInfo } from "@opencode/client"

export const modelKey = (model: ModelInfo) => `${model.providerID}/${model.id}`
export const workerModel = (model: ModelInfo) => model.enabled && model.capabilities.tools && (!model.type || model.type === "chat")

// Gateways often omit release dates. Compare numeric versions within a family, never across families.
export function frontierModels(models: ModelInfo[], provider: string) {
  const available = models.filter(model => workerModel(model) && model.status !== "deprecated")
  const families = [/^gpt-\d/, /claude-opus/, /claude-sonnet/, /^gemini-\d/, /claude-mythos/, /claude-fable/, /^grok-\d/, /^deepseek-/]
  const leaf = (model: ModelInfo) => model.id.split("/").at(-1)!
  const version = (model: ModelInfo) => leaf(model).match(/\d+(?:[.-]\d+)*/)?.[0].replaceAll("-", ".") ?? ""
  const order = new Intl.Collator("en", { numeric: true })
  const picks = families.flatMap(family => {
    const candidates = available.filter(model => family.test(leaf(model)) &&
      !/-(mini|nano|flash|lite|cyber|healthcare|law|fast|low|medium|high|xhigh|max)(-|$)/.test(leaf(model)))
      .sort((a, b) => order.compare(version(b), version(a)) || Number(b.providerID === provider) - Number(a.providerID === provider) || b.time.released - a.time.released)
    const unique = new Map<string, ModelInfo>()
    for (const model of candidates) {
      if (unique.size === 4 || version(model) !== version(candidates[0])) break
      if (!unique.has(leaf(model))) unique.set(leaf(model), model)
    }
    return [...unique.values()]
  })
  return picks.length ? picks : rankedModels(available, {}).slice(0, 6)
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
