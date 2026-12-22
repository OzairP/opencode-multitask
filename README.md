# OpenCode Multitask

Live multitask coordination for OpenCode 2.x. The coordinator stays on the left. Real workers appear above its composer.

```text
multitask   general ▾   Agent chooses ▾
⠋ general · Inspect plugin APIs
✓ general · Check terminal layout
```

## Use

Install the macOS release once, then run `ocm` from any project:

```sh
tar -xzf opencode-multitask-0.6.0-darwin-arm64.tar.gz
./opencode-multitask-0.6.0-darwin-arm64/install.sh
ocm
```

Use `darwin-x64` on Intel Macs when a verified Intel release is available. Install OpenCode 2.3.2 or a later stable 2.x release. Patch and minor updates do not require reinstalling `ocm`.

The bundle includes its runtimes. Node, npm, Bun, and development checkouts are not required.

```sh
ocm                  # Open in the current directory
ocm -c               # Continue the last session
ocm ~/code/project   # Open another project
ocm -s SESSION_ID    # Resume a specific session
```

Press **Shift+Tab** to cycle **Build → Multitask → Plan** on the new-session screen or in a conversation. Select Multitask and send your task. OpenCode commits the selection when you submit the prompt. The coordinator can delegate from the first message.

- `/multitask` or `/mt` enables or disables mode for this conversation.
- `/mt-agent` selects the agent for new workers.
- `/mt-model` selects **Agent chooses**, **Inherit parent**, or a specific worker model and optional variant.
- `/mt-trace` or **Ctrl+X, V** opens the worker selector. You can also click a row.
- `/mt-stop` selects a worker to stop. You can also ask the coordinator to stop one.

**Agent chooses** is the default for new conversations. The coordinator sees a live shortlist of frontier model IDs and variants and can choose any enabled, tool-capable chat model per task. The shortlist groups common families by version, not benchmark scores. If the coordinator omits the model, the worker inherits the parent model and variant.

**Inherit parent** forces inheritance. A pinned model overrides the coordinator’s choice. Existing conversations retain their setting; switch with `/mt-model`. Follow-ups preserve the original worker’s model.

### Opt into a subcoordinator

Nesting is off by default. To allow one extra level in a project, merge this into its `opencode.json`:

```jsonc
{
  "$schema": "https://opencode.ai/config.json",
  "experimental": { "subagent_depth": 2 }
}
```

This raises OpenCode’s project-wide depth ceiling. In a Multitask conversation, run `/mt-subcoordinators` to opt in. Choose `general` or `explore` in `/mt-agent`. The composer shows **subcoordinators on**. Try: “Give a subcoordinator the API review. Let it split the review across workers and bring me one summary.”

The root may create up to three `mt-subcoordinator` sessions alongside ordinary workers. Each lead can create up to three workers, for nine nested workers total. Completed sessions count toward both limits. Leads cannot create other leads. Follow-ups reuse the same slots. Each lead follows `/mt-model` and `/mt-agent` for new workers. These limits apply to this team's native `subagent` calls, not ordinary root workers or total model spend.

Run `/mt-subcoordinators` again to prevent further delegation. Existing work continues. Use `/mt-stop` on the lead to interrupt its subtree. Turning multitask off clears the opt-in.

### Follow up with a worker

Send the follow-up through the main composer. For example: “Ask the worker checking the terminal layout to test a narrow window too.” The coordinator can send that instruction to the same worker while it runs or resume its session after it finishes.

### Read batch progress

Each worker report wakes the coordinator. **1/3 workers still working** means the coordinator delegated to three distinct workers in this batch and is waiting for one more report. A follow-up to a worker in the same batch keeps the total at three.

The coordinator can act on a partial result or end its turn and wait for the next report. At **0/3**, all three workers have reported. The plugin asks the coordinator to summarize their results, including any failures or cancellations. The next delegation starts a new batch.

OpenCode remembers the session agent. Reconnect restores worker rows from server records. `/mt` checks for pending work before exiting. Switching agents with Shift+Tab does not cancel running workers.

## Worker view

The pane opens only when you select a worker. It shows the actual prompts, assistant output, tool calls, and results.

The pane is read-only. Use **Ctrl+X, Right** to focus it and **Ctrl+X, Left** to return to the coordinator. Scroll with the mouse or **↑/↓**, **J/K**, **Page Up/Down**, **Home/End**. Press **Escape** to close it or **F** to expand it. Narrow terminals use fullscreen.

Rows distinguish queued, running, waiting, done, failed, cancelled, and idle workers. Inactive rows drop off the composer after five minutes. A worker with pending work or an open trace stays visible. Use `/mt-trace` to reopen an older worker; sending it another task brings its row back. Native permission and question dialogs appear in the coordinator view.

Both transcript views open the latest 40 messages. With the pane focused, press `[` for the previous 40 messages or `]` for the next 40. Click **Latest** to return to live output.

## Native renderer

`ocm --version` shows the bundled renderer's OpenCode version. When the running service matches, `ocm` enables that renderer automatically. Otherwise it uses the installed `opencode` with the same service. The panel uses the host transcript API when available and displays **native renderer** in its header. Without that API it shows a live text and JSON transcript.

The launcher preserves your current directory and inline CLI preferences. It connects to the existing managed service and uses your credentials and session history.

The development launcher remains available for work on the host extension:

```sh
~/opatel/opencode-multitask/bin/opencode-multitask \
  --session YOUR_SESSION_ID /path/to/project
```

That development command requires the companion checkout. The installed `ocm` command is independent of both source repositories.

Running regular `opencode` also loads the registered plugin. Both clients use real workers.

## Installation

The release installer performs these steps:

- Copies the bundle into `~/.local/share/opencode-multitask/releases/`.
- Creates `~/.local/bin/ocm`.
- Registers the installed plugin in the global OpenCode configuration.
- Replaces a previous local registration of this plugin.
- Preserves configuration comments, unrelated plugins, and existing plugin options.
- Saves a backup before a configuration change.

The installer respects `XDG_DATA_HOME`, `XDG_CONFIG_HOME`, and `OCM_BIN_DIR`. It prints a PATH instruction when required.

To update, extract the next compatible archive and run its `install.sh`. Old version directories remain available.

For source development only, add the local plugin directory to `~/.config/opencode/opencode.jsonc`:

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

Select Build before uninstalling the plugin from a Multitask session.

To remove the installed bundle, remove its plugin entry from the global configuration. Then remove `~/.local/bin/ocm` and `~/.local/share/opencode-multitask`.

## Development

```sh
bun install
bun run test
bun run typecheck
```

Use the official `typescript` package. The previous `@typescript/typescript6` alias contained a self-referencing launcher and did not check files.

`src/coordinator.ts` owns mode and stop operations. `src/delegation.ts` applies worker selections. `src/workers.ts` reads live state. `src/tui.tsx` renders controls and transcripts.

The approved design and commit sequence are in `docs/plans/2026-11-18-live-multitask-design.md`.

See [release verification](docs/releasing.md) and the [upstream feature comparison](docs/upstream.md) before upgrading.
