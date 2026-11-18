# Live integration verification

Verified on November 18, 2026, against OpenCode 2.3.2.

## Automated checks

- Plugin suite passes 12 tests.
- The official TypeScript 6.0.2 compiler passes `bun run typecheck`.
- Oxlint reports no findings for plugin source and tests.
- Host `bun run check` passes with Node 24 and Bun 1.4.4.
- The full host TUI suite passes 1,678 tests, skips two, and has zero failures.

## Installed checks

The test conversation is `ses_e0fe3fa8cffe7bXdzGZjnkKgah`.

- Two native workers ran independent tasks in parallel.
- Both workers inherited the coordinator model and `high` variant.
- Native reports reached the coordinator, which returned `LIVE_CHECK_OK` with both results.
- A follow-up reached the existing multiplication worker and produced `FOLLOWUP_CHECK_OK`.
- That worker retained `general` after the selector changed to `explore`.
- A new worker used `explore`.
- Active work blocked mode exit with a readable RPC error.
- The stop RPC interrupted a real worker. Its parent received a cancellation report.
- A restarted TUI restored mode, selections, and worker rows.
- Native transcripts displayed real history in wide and narrow terminal layouts.
- Disabling mode removed the native instruction entry.
- The original conversation retained its default, disabled mode.

The test conversation used approximately $0.70 in model calls. Its workers are idle, and multitask mode is disabled.

The temporary TUI processes are closed. The existing background service remains at PID 42182.

## Scope limits

The native renderer uses the companion source checkout. Regular clients use the plain live transcript.

The plugin supports the local managed service. Its public client supplies job and inbox operations absent from the server plugin SDK.

Native interruption stops session execution. Detached background jobs retain OpenCode's native lifecycle.

Transcript views mount all loaded rows. Large histories can increase memory use.
