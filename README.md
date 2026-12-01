# Bastion for Orca

An unofficial port of [opencode-bastion](https://github.com/PVLPM/opencode-bastion) to Orca. Not made or endorsed by Bastion's author, OpenCode or Orca.

An [Orca](https://github.com/stablyai/orca) plugin: a right-sidebar panel that shows the lead agent of the workspace you are in (Claude Code, Codex, any agent Orca tracks) as an orchestrator card with its subagents and orchestration workers under it, joined by connector lines, plus a "Lanes" timeline.

- The panel follows the workspace on screen. A list at the top shows every lead with its status; clicking one shows it until you move to another workspace.
- A waiting agent says what it waits on ("Needs you: Bash"), and a status bar item ("2 need you") jumps to the one that has waited longest.
- Clicking a card switches Orca to that agent's workspace.
- Background commands stay hidden until you ask for them.

## Credits

This plugin is a port of [opencode-bastion](https://github.com/PVLPM/opencode-bastion) by PVLPM, the Agent Fleet plugin for OpenCode Desktop, and it uses Bastion's code, not only its idea: the whole panel UI (cards, connectors, lanes, styles) is Bastion's, copied into `vendor/bastion/` under its MIT license. Two of those files carry small local changes. `vendor/bastion/NOTICE.md` lists what was copied, from which commit, and each change; `vendor/bastion/LICENSE` is Bastion's license. The provider logos Bastion ships have their own terms, in `vendor/bastion/src/ui/logos/NOTICE.md`.

What is new here is the Orca side: reading Orca's fleet (`src/fleet.ts`, `src/worker.ts`), turning it into Bastion's view model (`src/adapter.ts`), and the shell around the panel (`app/`).

## How it works

Orca's plugin API does not expose subagents, so the plugin's worker runs `orca worktree ps --json` (the CLI bundled with Orca) and the panel asks for it every 3 s while it is visible. Nothing leaves your machine.

It asks for two capabilities: `agent:read` (to refresh the status bar item when an agent's status changes) and `storage:own` (to remember the lanes' size and the recorded lane history).

What it reads and keeps: `orca worktree ps` reports every agent's title, latest prompt, last message and current tool, and the worker reads all of it to draw the cards. The recorded lane history is saved in the plugin's own storage on your machine and includes the start of each task or prompt (up to 300 characters) as the lane label. Nothing is sent anywhere, and there is no tracking or analytics.

## Build

The panel ships prebuilt in `dist/` (Orca has no build step and panels have no network).

```sh
npm install
npm run build      # vite -> dist/
orca plugin types .  # writes Orca's typings to .orca/types, which the type-check needs
npm run typecheck    # the panel
orca plugin test .
orca plugin check .
```

## What stays blank, and why

- Tokens, cost, context usage, line counts and reasoning effort: Orca does not report them, and they are never estimated.
- A lead's model: Orca gives none, so the card names the product (Claude Code, Codex). Subagents show their model.
- Lanes: Orca keeps no history, so they cover only what the plugin has recorded since it was first opened.
- Approving a permission prompt from the panel: Orca offers plugins no way to answer one.
- Opening one chat: Orca can switch workspaces but not focus a chat tab, so a card opens its lead's workspace. Folder workspaces cannot be switched to at all.

## License

MIT, see `LICENSE`. The vendored opencode-bastion UI, the provider marks and the bundled solid-js keep their own licenses: see `THIRD_PARTY_NOTICES.md`.
