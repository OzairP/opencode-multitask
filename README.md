# OpenCode Multitask

Live multitask coordination for OpenCode 2.3.2. The coordinator stays on the left. Real workers appear above its composer.

```text
multitask   general ▾   Inherit parent ▾
⠋ general · Inspect plugin APIs
✓ general · Check terminal layout
```

## Use

Run `/multitask`, then send your task through the main composer. The coordinator can delegate independent tasks through OpenCode's native subagent tool.

- `/multitask` or `/mt` enables or disables mode for this conversation.
- `/mt-agent` selects the agent for new workers.
- `/mt-model` selects the model and optional variant for new workers.
- `/mt-trace` or **Ctrl+X, V** opens the worker selector. You can also click a row.
- `/mt-stop` selects a worker to stop. You can also ask the coordinator to stop one.

The selected agent and model are explicit choices. **Inherit parent** uses the coordinator's model and variant at delegation time. Existing workers keep their settings when you send follow-ups.

Send worker follow-ups through the main composer. OpenCode delivers native worker reports into the coordinator's context. The plugin does not duplicate those reports.

Mode starts off in each conversation. Settings persist across TUI restarts. Reconnect restores worker rows from server records. Exit waits until workers have no active or pending work.

## Worker view

The pane opens only when you select a worker. It shows the actual prompts, assistant output, tool calls, and results.

The pane is read-only. Use **Ctrl+X, Right** to focus it and **Ctrl+X, Left** to return to the coordinator. Scroll with the mouse or **↑/↓**, **J/K**, **Page Up/Down**, **Home/End**. Press **Escape** to close it or **F** to expand it. Narrow terminals use fullscreen.

Rows distinguish queued, running, waiting, done, failed, cancelled, and idle workers. Native permission and question dialogs appear in the coordinator view.

## Native renderer

Use the companion client for OpenCode's native transcript renderer:

```sh
~/opatel/opencode-multitask/bin/opencode-multitask \
  --session YOUR_SESSION_ID /path/to/project
```

The launcher runs `~/opatel/opencode-native-transcript` with Bun 1.4.4 against the existing background service. Its pane header includes **native renderer**.

Regular `opencode` uses a plain live transcript fallback. Both clients use real workers. The fallback shows stored message content as text and JSON.

## Installation

Add this package to `~/.config/opencode/opencode.jsonc`. The server registration loads both server and TUI parts.

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "plugins": ["/Users/opatel/opatel/opencode-multitask"]
}
```

Remove the previous TUI-only entry from `cli.json`. OpenCode reloads configuration and plugin sources automatically.

Mode applies per conversation across all projects where the plugin loads. The server plugin uses native session instructions, tool hooks, and typed RPC.

## Considerations

- Real workers use model credits and can edit files under native permissions.
- Workers share the checkout. Coordinator instructions assign separate file ownership.
- Mode changes apply at the next model step. Conversation history remains after exit.
- The coordinator decides which tasks can run in parallel.
- The local background service provides job and inbox reads omitted from the server plugin SDK. Standalone servers are not supported.
- Stop cancels pending inputs and interrupts native session execution. Detached background jobs follow OpenCode's own lifecycle.
- Native and plain transcripts currently mount all loaded rows. Very long histories can use more memory.

Disable multitask mode before uninstalling the server plugin so it removes its instruction entry.

## Development

```sh
bun install
bun test
bun run typecheck
```

Use the official `typescript` package. The previous `@typescript/typescript6` alias contained a self-referencing launcher and did not check files.

`src/coordinator.ts` owns mode and stop operations. `src/delegation.ts` applies worker selections. `src/workers.ts` reads live state. `src/tui.tsx` renders controls and transcripts.

The approved design and commit sequence are in `docs/plans/2026-11-18-live-multitask-design.md`.
