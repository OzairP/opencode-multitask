import { readFileSync } from "node:fs"

const arms = ["baseline", "strategy", "catalog", "inherit"]
type Run = {
  arm: string; seconds: number; tokens: number; workers: number; failures: number; corrections: number; passed: boolean
  supported?: string[]; sources?: string[]; unresolved?: number
}
type Trial = { task: string; trial: number; kind: string; required?: string[]; runs: Run[] }

const count = (n: number) => Number.isSafeInteger(n) && n >= 0
const id = (s: string) => typeof s === "string" && s.length > 0 && s === s.trim()
const ids = (values?: string[]): values is string[] => Array.isArray(values) && values.every(id)

export function compare(trials: Trial[]) {
  if (!trials.length) throw new Error("No trials")
  const seen = new Set<string>()
  return trials.flatMap(({ task, trial, kind, required = [], runs }) => {
    const key = JSON.stringify([kind, task, trial])
    if (!id(task) || !count(trial) || !["research", "engineering"].includes(kind)) throw new Error(`Invalid trial: ${key}`)
    if (seen.has(key)) throw new Error(`Duplicate trial: ${key}`)
    seen.add(key)
    if (!Array.isArray(runs) || runs.length !== arms.length || !arms.every(arm => runs.some(run => run?.arm === arm)))
      throw new Error(`Expected exactly these arms: ${arms.join(", ")} in ${key}`)
    if (runs.some(run => "required" in run) || !ids(required) || new Set(required).size !== required.length ||
      (kind === "research" ? required.length === 0 : required.length > 0))
      throw new Error(`Invalid coverage rubric: ${key}`)

    const base = runs.find(run => run.arm === "baseline")!
    return runs.map(({ arm, passed, seconds, tokens, workers, failures, corrections, supported, sources, unresolved }) => {
      if (typeof passed !== "boolean" || !Number.isFinite(seconds) || seconds < 0 || ![tokens, workers, failures, corrections].every(count))
        throw new Error(`Invalid measurements for ${arm} in ${key}`)
      const row = { task, trial, kind, arm, passed, seconds, tokens, workers, failures, corrections,
        outcome: passed === base.passed ? "same" : passed ? "gain" : "loss",
        secondsDelta: seconds - base.seconds, tokensDelta: tokens - base.tokens }
      if (kind === "engineering") return row
      if (!ids(supported) || !ids(sources) || unresolved === undefined || !count(unresolved) || (supported.length && !sources.length))
        throw new Error(`Invalid evidence for ${arm} in ${key}`)
      const findings = new Set(supported)
      const coverage = required.filter(fact => findings.has(fact)).length / required.length
      if (passed && (coverage < 1 || unresolved)) throw new Error(`Unsupported pass for ${arm} in ${key}`)
      const uniqueSources = new Set(sources).size
      return { ...row, coverage, uniqueFindings: findings.size, uniqueSources, duplicateSources: sources.length - uniqueSources, unresolved }
    })
  })
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error("Usage: bun script/eval-routing.ts trials.jsonl")
  const trials = readFileSync(process.argv[2], "utf8").split("\n").filter(line => line.trim()).map(line => JSON.parse(line))
  for (const row of compare(trials)) console.log(JSON.stringify(row))
}
