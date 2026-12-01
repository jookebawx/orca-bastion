# Vendored: opencode-bastion

The panel UI is copied unchanged from https://github.com/PVLPM/opencode-bastion
at commit `a0f4b70790ad0774c2445f249eeaa6c1464a48d9` (also in `UPSTREAM-COMMIT`), MIT licensed (see `LICENSE`).

Copied files, byte-identical except those under Local modifications: `src/ui/**` (except `pill.ts`), `src/model/types.ts`,
`src/model/format.ts`, `preview/ui.tsx`.

Not copied, because nothing here uses them: the rest of upstream, including `src/ui/pill.ts`, `preview/tokens.css`
(this plugin's own `app/tokens.css` started as a copy of it) and `preview/fixtures.ts`.

The provider logos under `src/ui/logos/` have their own terms: see `src/ui/logos/NOTICE.md`.

Bastion for Orca adapts around these files in `src/adapter.ts` and `app/`, and edits them only where the behaviour lives inside them.

## Local modifications

- `src/ui/agent-lanes.tsx`: takes optional `prefs`/`onPrefs` so the host can remember open/closed, height and Fit/Detail (exports `LanePrefs`); default height 176 -> 120 px so more cards fit; removes the lane watermark, a faint copy of the lane title painted behind the blocks that showed around a short block and read as its label spilling out.
- `src/ui/fleet-panel.tsx`: passes `lanePrefs`/`onLanePrefs` through to `AgentLanes`.

