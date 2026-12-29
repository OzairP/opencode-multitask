# OpenCode Multitask

## Homebrew (Apple Silicon)

```sh
brew tap anomalyco/tap
brew install ozairp/tap/opencode-swarm
opencode-swarm install
```

Keep `~/.local/bin` before Homebrew in `PATH`. Verify with `which -a opencode`. The user shim enhances interactive sessions, `-c`, `-s` and explicit paths such as `./project`. Stock commands, unknown flags and remote sessions go to `anomalyco/tap/opencode-v2`. Use `opencode-swarm` or `ocm` for the enhanced launcher directly. `brew upgrade` updates the formula through stable opt links. To remove the integration, run `opencode-swarm uninstall` before `brew uninstall opencode-swarm`. An existing standalone `ocm` registration is restored when available.

Live multitask coordination for OpenCode 2.x. The coordinator stays on the left. Real workers appear above its composer.

```text
multitask   general ▾   Agent chooses ▾
⠋ general · Inspect plugin APIs
✓ general · Check terminal layout
```

## Use

Install the macOS release once, then run `opencode` from any project:

```sh
tar -xzf opencode-multitask-0.6.1-darwin-arm64.tar.gz
./opencode-multitask-0.6.1-darwin-arm64/install.sh
opencode
```

Use `darwin-x64` on Intel Macs when a verified Intel release is available. Install OpenCode 2.3.2 or a later stable 2.x release. Patch and minor updates do not require reinstalling `ocm`.

The bundle includes its runtimes. Node, npm, Bun, and development checkouts are not required.

```sh
ocm                  # Open in the current directory
ocm -c               # Continue the last session
ocm ~/code/project   # Open another project
ocm -s SESSION_ID    # Resume a specific session
```

Use your usual `opencode` command. Swarm is a conversation mode; `ocm` is optional for rich worker transcripts. Press **Shift+Tab** to cycle **Build → Swarm → Plan** on the new-session screen or in a conversation. Select Swarm and send your task. OpenCode commits the selection when you submit the prompt. The coordinator can delegate from the first message.

- `/swarm` enables or disables mode for this conversation.
- `/supervise` opens a context picker in a root Swarm session. `/supervisor` returns to the linked coordinator. Repeating `/supervise` on the same source reopens its existing supervisor.
- `/swarm-agent` selects the agent for new workers.
- `/swarm-model` selects **Agent chooses**, **Inherit parent**, or a specific worker model and optional variant.
- `/swarm-trace` or **Ctrl+X, V** opens the worker selector. You can also click a row.
- `/swarm-stop` selects a worker to stop. You can also ask the coordinator to stop one.
- `/swarm-limit` sets the conversation’s concurrency limit (1–32, default 6). Direct and nested ordinary workers share slots. Coordinators have their own limits; steering a busy worker needs no extra slot. Lowering the limit leaves existing work running. Swarm checks its native `subagent` dispatches and manual recoveries. At capacity, the coordinator defers excess assignments until reports arrive, rather than blocking a tool call. This is not a durable job queue or a cap on external processes or Code Mode agents.
- `/swarm-resume` continues a failed or interrupted worker in its own session with the same model. OpenCode handles transient provider retries. Recovery requires explicit selection and checks the subtree for running work and pending messages. The worker must reconcile external jobs before continuing; detached processes are not discoverable through OpenCode alone.

**Agent chooses** is the default for new conversations. The [coordinator prompt](src/coordinator.ts) gives task-specific preferences. For example, “Sonnet 5.6+” means 5.6 or a newer stable general-purpose successor in that family, not a version pin. User requests and workflow rules take priority. The tool lists enabled, non-deprecated, tool-capable chat routes and their variants without ranking them. For catalogs over 8,192 characters, it directs the coordinator to model discovery instead. Omitting the model inherits the parent’s model and variant.

**Inherit parent** forces inheritance. A pinned model overrides the coordinator’s choice. Existing conversations retain their setting; switch with `/swarm-model`. Follow-ups preserve the original worker’s model.

Swarm starts broad research with independent sources and perspectives, then targets gaps and conflicting evidence. For debugging it tests competing hypotheses; for implementation it splits independent ownership boundaries. Simple tasks can stay with one agent. In automatic mode the coordinator chooses capability by task and reasoning effort by uncertainty. These are prompt preferences, not fixed worker counts or guaranteed model choices.

### Subcoordinators

### Put a coordinator above this session

Choose **Compact** in the picker or run one command directly:

- `/supervise compact` quotes up to three recent user messages, three settled replies and a completed checkpoint if found within the latest 200 messages. No summarization call.
- `/supervise fork` uses OpenCode's native fork of settled conversation history. The source keeps its running tools and workers.
- `/supervise new` starts with no conversation history. The supervisor knows which session it supervises.

The new Swarm session uses the same directory, model and session permissions. Give it a broader objective when ready. Until its first turn, reports wait in its inbox. After that, final replies and failures can wake it. The `swarm_message` tool sends steering down one level or escalates a blocker up one level. Ordinary tool activity only updates the UI.

OpenCode 2.7.0 keeps both sessions as roots. Swarm stores the link and includes the original tree in its worker list, stop command and worker budget. Use `/swarm-stop` for a linked subtree. Native parent deletion and interruption do not cascade across the link. Keep both sessions in the same directory and in Swarm mode. Delivery depends on the plugin being active; a service crash before inbox admission can lose a report.

### Delegate new workstreams

Swarm starts with ordinary subagents only. They do their own work and checks. A subcoordinator can delegate to more subagents. Opt in per conversation with an explicit limit:

```text
/swarm-subcoordinators 2    Limit this conversation to two leads
/swarm-subcoordinators 0    Disable further delegation by leads
```

The installer sets OpenCode’s global nesting depth to at least two. Try: “Give a subcoordinator the API review. Let it split the review across workers and bring me one summary.”

Each lead can create up to three workers, for nine nested workers total. Completed sessions count toward both limits. Leads cannot create other leads. Follow-ups reuse the same slots. Leads follow `/swarm-model` and use `general` or `explore` workers. The cap excludes ordinary root workers.

Lowering the limit does not cancel existing work. Use `/swarm-stop` on a lead to interrupt its subtree.

### Follow up with a worker

Send the follow-up through the main composer. For example: “Ask the worker checking the terminal layout to test a narrow window too.” The coordinator can send that instruction to the same worker while it runs or resume its session after it finishes.

### Read batch progress

OpenCode wakes the coordinator for native reports and can deliver several together. Swarm names changed assignments, prioritizes blockers and asks for one summary when the batch settles. Replayed notices do not request another summary. This changes reporting, not native inference scheduling. **1/3 workers still working** means one worker still has work outstanding. A follow-up to a worker in the same batch keeps the total at three.

The coordinator can act on a partial result or end its turn and wait for the next report. At **0/3**, all three workers have reported. The plugin asks the coordinator to summarize their results, including any failures or cancellations. The next delegation starts a new batch.

OpenCode remembers the session agent. Reconnect restores worker rows from server records. `/swarm` checks for pending work before exiting. Switching agents with Shift+Tab does not cancel running workers.

## Worker view

At 64 columns or wider, a running assignment can show its current tool activity, such as `Running bun test` or `Reading file`. The tray uses live events, so after reconnecting it waits for the next tool call. When calls overlap, the latest active call is shown. Full commands and paths stay out of the tray.

The pane opens only when you select a worker. It shows the actual prompts, assistant output, tool calls, and results.

The pane is read-only. Use **Ctrl+X, Right** to focus it and **Ctrl+X, Left** to return to the coordinator. Scroll with the mouse or **↑/↓**, **J/K**, **Page Up/Down**, **Home/End**. Press **Escape** to close it or **F** to expand it. Narrow terminals use fullscreen.

The worker tree grows up from the composer. Each row shows the assignment, model and variant. Indented workers appear above the subcoordinator who assigned them. The coordinator’s model stays below the composer. Only overrides for new workers appear above the tree. Rows distinguish queued, running, waiting, done, failed, cancelled, and idle workers. Inactive rows drop off the composer after five minutes. A worker with pending work or an open trace stays visible. Use `/swarm-trace` to reopen an older worker; sending it another task brings its row back. Native permission and question dialogs appear in the coordinator view.

Both transcript views open the latest 40 messages. With the pane focused, press `[` for the previous 40 messages or `]` for the next 40. Click **Latest** to return to live output.

## Native renderer

Run `ocm` directly after updating OpenCode. It starts a missing service or upgrades an older compatible service using the installed `opencode`, without downgrading a newer one. `ocm --version` shows the bundled renderer's OpenCode version. When the resulting service matches, `ocm` enables that renderer automatically. Otherwise it uses the installed `opencode` with the same service. The panel uses the host transcript API when available and displays **native renderer** in its header. Without that API it shows a live text and JSON transcript.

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

Select Build before uninstalling the plugin from a Swarm session.

To remove the installed bundle, remove its plugin entry from the global configuration. Then remove `~/.local/bin/ocm` and `~/.local/share/opencode-multitask`.

## Development

Use the [routing evaluation](docs/routing-evaluation.md) to compare automatic selection with inheritance on matched research and engineering tasks.

```sh
bun install
bun run test
bun run typecheck
```

Use the official `typescript` package. The previous `@typescript/typescript6` alias contained a self-referencing launcher and did not check files.

`src/coordinator.ts` owns mode and stop operations. `src/delegation.ts` applies worker selections. `src/workers.ts` reads live state. `src/tui.tsx` renders controls and transcripts.

The approved design and commit sequence are in `docs/plans/2026-11-18-live-multitask-design.md`.

See [release verification](docs/releasing.md) and the [upstream feature comparison](docs/upstream.md) before upgrading.
