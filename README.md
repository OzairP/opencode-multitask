# OpenCode Multitask

A minimal **UI + simulation prototype** for OpenCode 2.3.2. Your main conversation stays on the left. Workers appear as vertically stacked rows immediately above its composer:

```text
multitask · simulation   general ▾   Inherit parent ▾
⠋ general · Inspect the plugin APIs
⠹ general · Review the interaction flow
✓ general · Verify the terminal layout
```

## Try it

- **`/multitask`** (or `/mt`): enter or leave multitask mode. Entering starts three simulated parallel workers. Leaving is blocked until all workers finish, roughly 30 seconds later.
- **Click a worker row**: view its complete read-only trace beside the main conversation. It streams the delegation prompt, assistant text, tool inputs/outputs, and final reply.
- **Ctrl+X, then V**, or **`/mt-trace`**: select a worker with the keyboard.
- **`/mt-agent`** or click the agent name: select an available subagent profile for future simulated delegations.
- **`/mt-model`** or click the model name: select an available tool-capable chat model, or inherit the parent model.
- **`/mt-demo <task>`**: simulate the coordinator delegating another task with those choices. This is a prototype control, not direct worker input.

The trace starts closed. It has no composer or task-management controls. Click it or use **Ctrl+X, then Right** to focus it. **↑/↓**, **J/K**, **Page Up/Down**, **Home/End**, and the mouse wheel scroll the trace. **End** resumes following new output. **Escape** closes it; **F** expands it. Narrow terminals use fullscreen instead of a split.

Workers' exact final messages appear in a compact, scrollable **simulated replies** area on the coordinator side above the rows. Every completed worker reports once; its trace remains available until the next demo run. Worker and model choices apply to future delegations, not workers already running.

## Simulation boundary

The native OpenCode composer still sends real messages to your current conversation. This plugin never intercepts those messages, sends model requests, creates subagents, modifies system instructions, or inserts fake results into real session history. It only reads the available agent/model catalogs for its pickers.

The companion OpenCode build exposes its native read-only transcript renderer. In that build the right pane uses the same Markdown, tool, diff, and grouping components as the main chat. The released 2.3.2 client falls back to the previous simulated trace rendering.

## Use the native renderer

Launch the custom client against the existing background server and this conversation:

```sh
~/opatel/opencode-multitask/bin/opencode-multitask --session ses_e1331ac00ffeHHUS5DwtT1bbk7 /Users/opatel
```

Then run `/multitask` and select a worker. Its header includes **native renderer**. Tool calls use OpenCode's normal grouping; click a group to expand it.

The launcher uses the companion source checkout at `~/opatel/opencode-native-transcript`, selects Bun 1.4.4, and enables the transcript experiment for that process. It connects explicitly to the installed server using `dev:live`; it does not replace or restart that server. The running stock TUI cannot acquire a new host API through plugin hot reload, so the native renderer requires this custom client.

`src/simulation.ts` includes the proposed coordinator instruction for a later live implementation: prefer parallel delegation, keep user communication in the parent, relay follow-ups, and synthesize final results. In this prototype, entering/exiting changes only the demo state. A live implementation would install/remove this session instruction and rely on native child reporting.

## Installation

Merge this TUI-only plugin into `~/.config/opencode/cli.json`:

```json
{
  "plugins": [
    {
      "package": "/Users/opatel/opatel/opencode-multitask",
      "options": {
        "sessionID": "YOUR_SESSION_ID"
      }
    }
  ]
}
```

OpenCode hot-reloads the plugin and configuration. The optional `sessionID` limits availability to that conversation. Without it, each conversation gets independent demo state. Mode starts off; nothing opens automatically. State survives plugin reloads in TUI-local memory and resets when the TUI exits.

Remove this entry to uninstall. To leave the mode, wait for workers to finish and run `/multitask` again.

## Development

```sh
bun install
bun test
bun run typecheck
```

`src/simulation.ts` owns deterministic mode, worker, and reporting state. `src/tui.tsx` renders rows and a read-only trace using native theme tokens. Tests cover exit blocking, once-only exact final replies, agent/model selection, vertical layout, full trace visibility, scrolling, and read-only controls.
