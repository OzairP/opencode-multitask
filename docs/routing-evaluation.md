# Compare Swarm routing on matched tasks

Use fresh sessions on the same OpenCode version, frozen repository, source corpus and model catalog. Keep coordinator model, effort, permissions, tool access, time limit and worker limit fixed. Run one plugin revision at a time in isolated configurations; do not change a shared service mid-trial. Randomize arm order within each trial. Record the exact revision and selected routes with the private trial notes.

- `baseline`: worker-order release 0.7.2, automatic model selection.
- `strategy`: first routing PR, automatic selection, original shortlist.
- `catalog`: second routing PR, automatic selection with task-fit examples.
- `inherit`: same revision as catalog, `/swarm-model` → Inherit parent.

## Workloads

1. **Research:** “Compare OpenCode worker coordination with an alternative and recommend what to borrow. Cite primary evidence and look for counterexamples.” Freeze the docs and source snapshots. Require supported findings for `dispatch`, `reuse`, `recovery`, `review`, and `counterexample`. Pass only with all five and no unresolved material contradiction.
2. **Diagnosis:** “Workers move in the tray as activity changes. Reproduce and fix it without losing nesting.” Start each arm on the same pre-fix tree. Run the stable-order regression from the 0.7.2 change and existing tests against the candidate. Pass only if both succeed.
3. **Bounded work:** “Identify the commands for selecting a worker model and stopping a worker, with their source locations.” Require both commands and correct locations. Extra agents confer no credit.

Grade blind to arm. Repeat each matched set at least three times before drawing conclusions. Compare fixed time and fixed token budgets separately. Include failures and timeouts as failed observations. Measure wall seconds to verified answer or cutoff; count input plus output tokens across the whole tree once, distinct workers, failed worker attempts and user corrections. Missing prices are not zero cost.

## Score observations

Write one private JSON object per line, one per arm per task and trial. Example format (illustrative, not a measurement):

```json
{"task":"survey","trial":1,"arm":"baseline","kind":"research","seconds":90,"tokens":4000,"workers":2,"failures":0,"corrections":0,"passed":false,"required":["dispatch","reuse","recovery","review","counterexample"],"supported":["dispatch","reuse"],"sources":["docs:dispatch","docs:dispatch"],"unresolved":1}
```

For research, use the same canonical fact IDs for equivalent findings, include only findings checked against their sources, and list canonical source IDs with repetitions. Count unresolved material contradictions. For engineering use `kind: "engineering"` and omit `required`, `supported`, `sources`, and `unresolved`.

Run `bun script/eval-routing.ts runs.jsonl > comparisons.jsonl`. The scorer rejects missing or duplicate arms and mismatched rubrics. Inspect paired gains and losses first, then coverage, duplication, elapsed time and token differences. The scorer does not call providers or judge citations. Keep raw session data out of the repository.
