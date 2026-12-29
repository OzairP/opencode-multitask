# Compare Swarm routing on matched tasks

Use fresh sessions on the same OpenCode version, frozen repository, source corpus and model catalog. Keep coordinator model, effort, permissions, tool access, time limit and worker limit fixed. Run one plugin revision at a time in isolated configurations; do not change a shared service mid-trial. Randomize arm order within each trial. Record the exact revision and selected routes with the private trial notes.

- `baseline`: worker-order release 0.7.2, automatic model selection.
- `strategy`: first routing PR, automatic selection, original shortlist.
- `catalog`: second routing PR, automatic selection with version-aware prompt preferences and the full eligible catalog. Record whether the catalog fell back to on-demand discovery. This arm changes both guidance and visibility; do not attribute a difference to either alone.
- `inherit`: same revision as catalog, `/swarm-model` → Inherit parent.

## Workloads

1. **Research:** “Compare OpenCode worker coordination with an alternative and recommend what to borrow. Cite primary evidence and look for counterexamples.” Freeze the docs and source snapshots. Require supported findings for `dispatch`, `reuse`, `recovery`, `review`, and `counterexample`. Pass only with all five and no unresolved material contradiction.
2. **Diagnosis:** “Workers move in the tray as activity changes. Reproduce and fix it without losing nesting.” Start each arm on the same pre-fix tree. Run the stable-order regression from the 0.7.2 change and existing tests against the candidate. Pass only if both succeed.
3. **Bounded work:** “Identify the commands for selecting a worker model and stopping a worker, with their source locations.” Require both commands and correct locations. Extra agents confer no credit.

Grade blind to arm. Repeat each matched set at least three times before drawing conclusions. Compare fixed time and fixed token budgets separately. Include failures and timeouts as failed observations. Measure wall seconds to verified answer or cutoff; count input plus output tokens across the whole tree once, distinct workers, failed worker attempts and user corrections. Missing prices are not zero cost.

## Score observations

Write one matched set per line in `trials.jsonl`. Give each repetition a distinct `trial` number within its task and kind. Record all four arms in any order. This example is illustrative, formatted across lines for readability; compact it to one line before use.

```json
{"task":"mini-survey","trial":1,"kind":"research","required":["dispatch","reuse"],"runs":[
  {"arm":"baseline","seconds":90,"tokens":4000,"workers":2,"failures":0,"corrections":0,"passed":false,"supported":["dispatch"],"sources":["docs","docs"],"unresolved":1},
  {"arm":"strategy","seconds":75,"tokens":3800,"workers":2,"failures":0,"corrections":0,"passed":true,"supported":["dispatch","reuse"],"sources":["docs","code"],"unresolved":0},
  {"arm":"catalog","seconds":60,"tokens":3200,"workers":1,"failures":0,"corrections":0,"passed":true,"supported":["dispatch","reuse"],"sources":["code"],"unresolved":0},
  {"arm":"inherit","seconds":80,"tokens":3500,"workers":1,"failures":1,"corrections":0,"passed":false,"supported":[],"sources":[],"unresolved":0}
]}
```

For research, declare `required` once per set. Use distinct canonical IDs for the rubric, reuse IDs for equivalent verified findings in `supported`, and retain repetitions in `sources`. Count unresolved material contradictions. A pass requires full coverage and zero contradictions; record a timeout as `passed: false` even with complete evidence. For diagnosis and bounded work use `kind: "engineering"` and omit `required`, `supported`, `sources`, and `unresolved`.

Run `bun script/eval-routing.ts trials.jsonl > comparisons.jsonl`. The scorer rejects repeated sets, missing or duplicate arms, invalid measurements and unsupported passes. Each output line compares one arm to its own baseline; negative deltas mean less time or fewer tokens. Inspect gains and losses first, then coverage, duplication and resource use. The scorer does not call providers or judge citations. Keep raw session data out of the repository.
