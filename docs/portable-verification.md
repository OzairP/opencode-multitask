# Portable bundle verification

Verified on November 19, 2026, on macOS Apple Silicon.

## Build

- The build fetched upstream commit `c0ad18b402eb2827fc1ee71c171b1177b3fc02d1` into its own cache.
- The checked-in patch produced the native transcript client.
- The release contains compiled executables and bundled plugin files.
- The archive includes the version manifest, checksums, source archive, and third-party notices.

## Installation

- The installer copied the release outside both development repositories.
- `ocm --version` and `ocm --help` ran from the installed command.
- The global configuration points to the installed plugin.
- OpenCode reports that the installed server, TUI, and RPC parts are active.
- The installer preserved unrelated plugins and settings.
- Automated checks cover comments, plugin order, existing options, repeat installation, and command-name conflicts.
- A clean temporary installation verified paths with spaces, the current directory, `-c`, and inline preference preservation.

## Checkout independence

A macOS filesystem sandbox denied reads from both development repositories. A negative check confirmed that `cat` could not read the plugin source.

The installed `ocm` client still opened the existing test conversation. It displayed worker rows and the native transcript in wide and narrow layouts.

The server loaded the copied plugin from `~/.local/share/opencode-multitask/releases/0.1.0-darwin-arm64/plugin`.

## Validation

- All 17 plugin, launcher, and installer tests passed.
- TypeScript checks passed.
- Oxlint checks passed.
- Archive checksum verification passed.

The native patch is unchanged from the earlier verified host extension. This phase reused existing worker history and made no model calls.

## Scope

Apple Silicon macOS is verified. The build supports an Intel target, which requires runtime verification on an Intel Mac.

The release requires OpenCode 2.3.2 and its local managed service. Public hosting and automatic update delivery remain separate release tasks.
