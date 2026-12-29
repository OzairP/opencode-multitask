import { readFileSync } from "node:fs"

const arms = ["baseline", "strategy", "catalog", "inherit"] as const
type Arm = typeof arms[number]
type Run = {
  task: string; trial: number; arm: Arm; seconds: number; tokens: number; workers: number
  kind: "research" | "engineering"; failures: number; corrections: number; passed: boolean
  required?: string[]; supported?: string[]; sources?: string[]; unresolved?: number
}

function validate(run: Run) {
  if (!run || typeof run !== "object") throw new Error("Expected a trial object")
  const counts = [run.tokens, run.workers, run.trial, run.failures, run.corrections]
  if (typeof run.task !== "string" || !run.task.trim() || !arms.includes(run.arm) ||
    !["research", "engineering"].includes(run.kind) || typeof run.passed !== "boolean" ||
    !Number.isFinite(run.seconds) || run.seconds < 0 || counts.some(n => !Number.isSafeInteger(n) || n < 0))
    throw new Error("Invalid trial or missing measurements")
  if (run.kind !== "research") return
  if (!run.required?.length || ![run.required, run.supported, run.sources].every(values =>
    Array.isArray(values) && values.every(value => typeof value === "string" && value.trim())) ||
    !Number.isSafeInteger(run.unresolved) || run.unresolved! < 0) throw new Error("Missing research evidence")
}

export function compare(runs: Run[]) {
  const trials = new Map<string, Map<Arm, Run>>()
  for (const run of runs) {
    validate(run)
    const key = JSON.stringify([run.kind, run.task, run.trial])
    const group = trials.get(key) ?? new Map<Arm, Run>()
    if (group.has(run.arm)) throw new Error(`Duplicate ${run.arm} in ${key}`)
    group.set(run.arm, run)
    trials.set(key, group)
  }
  if (!trials.size) throw new Error("No runs")
  return [...trials].map(([key, group]) => {
    if (group.size !== arms.length) throw new Error(`Incomplete comparison: ${key}`)
    const base = group.get("baseline")!
    const required = new Set(base.required)
    return arms.map(arm => {
      const run = group.get(arm)!
      const {task, trial, kind, passed, seconds, tokens, workers, failures, corrections} = run
      const common = {task, trial, kind, arm, passed, seconds, tokens, workers, failures, corrections,
        outcome: passed === base.passed ? "same" : passed ? "gain" : "loss",
        secondsDelta: seconds - base.seconds, tokensDelta: tokens - base.tokens}
      if (kind !== "research") return common
      if (new Set(run.required).size !== required.size || run.required!.some(id => !required.has(id)))
        throw new Error(`Mismatched coverage rubric: ${key}`)
      const findings = new Set(run.supported)
      const sources = new Set(run.sources)
      return {...common, coverage: [...required].filter(id => findings.has(id)).length / required.size,
        uniqueFindings: findings.size, uniqueSources: sources.size,
        duplicateSources: run.sources!.length - sources.size, unresolved: run.unresolved}
    })
  }).flat()
}

if (import.meta.main) {
  if (!process.argv[2]) throw new Error("Usage: bun script/eval-routing.ts runs.jsonl")
  const rows = readFileSync(process.argv[2], "utf8").split(/\r?\n/).filter(line => line.trim()).map(line => JSON.parse(line))
  for (const row of compare(rows)) console.log(JSON.stringify(row))
}
