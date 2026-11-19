# Portable macOS bundle

The user approved full-auto implementation and local commits for a macOS installable bundle.

## User flow

1. Extract the release archive.
2. Run `./install.sh`.
3. Run `ocm` from any project.
4. Use `/multitask` in the conversation.

`ocm` preserves the caller's directory and forwards OpenCode session flags. It uses the existing managed service and credentials.

## Release contents

- A compiled `ocm` launcher with its runtime.
- The compiled OpenCode client with the native transcript patch.
- Self-contained plugin bundles.
- The installer, version manifest, and license notices.

End users need a compatible OpenCode installation. They do not need Node, npm, Bun, or either development checkout.

## Build inputs

`upstream.json` pins OpenCode and Bun. The build fetches the exact upstream commit and applies `patches/native-transcript.patch`.

The macOS release initially targets Apple Silicon. Intel builds use the same script with a target argument and require separate runtime verification.

## Commit sequence

1. `feat(cli): add portable ocm launcher`
2. `build: package native macOS client`
3. `feat(install): install standalone multitask bundle`

## Verification

Test argument forwarding, environment merges, compatibility checks, configuration preservation, and installation with spaces in paths.

Verify the compiled client from an installed copy. Use filesystem isolation to deny access to both checkouts during the final check.
