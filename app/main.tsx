import { Show, createMemo, createSignal, onCleanup, onMount } from 'solid-js'
import { render } from 'solid-js/web'

import './tokens.css'
import '../vendor/bastion/src/ui/radar.css'
import '../vendor/bastion/src/ui/styles.css'
import './shell.css'

import { FleetPanel } from '../vendor/bastion/src/ui/fleet-panel'
import type { LanePrefs as BastionLanePrefs } from '../vendor/bastion/src/ui/agent-lanes'
import { ui } from './ui'
import { LeadList } from './lead-list'
import { installTips } from './tips'
import type { Beam } from '../vendor/bastion/src/model/types'
import { badge, detectBeams, pickLead, recordLanes, toFleetView, toLanesView, type LaneHistory } from '../src/adapter'
import { commandCount, remember, splitLeads, withCommands } from '../src/fleet'
import { STORAGE_KEY, defaultPrefs, parsePrefs, trimHistory, type Prefs } from '../src/prefs'
import type { Fleet } from '../src/protocol'

const applyTheme = () => {
  document.documentElement.dataset.colorScheme = document.documentElement.classList.contains('light') ? 'light' : 'dark'
}
applyTheme()
orca.on('theme', applyTheme)

const POLL_MS = 3000
const BEAM_MS = 1500
const LOAD_MS = 400
const SAVE_MS = 1000

// Stored state is best effort: with no storage access (or a slow store) the panel runs from defaults and keeps state in memory.
let storageOk = true
const loadPrefs = async (): Promise<Prefs> => {
  try {
    const stored = await Promise.race([orca.storage.get(STORAGE_KEY), new Promise<null>((resolve) => setTimeout(resolve, LOAD_MS, null))])
    return parsePrefs(stored)
  } catch {
    storageOk = false
    return defaultPrefs()
  }
}

function App() {
  const [fleet, setFleet] = createSignal<Fleet>()
  const [history, setHistory] = createSignal<LaneHistory>({})
  const [pinned, setPinned] = createSignal<string>()
  const [showCommands, setShowCommands] = createSignal(false)
  const [beams, setBeams] = createSignal<readonly Beam[]>([])
  const [error, setError] = createSignal<string>()
  const [now, setNow] = createSignal(Date.now())
  // Read by the lanes region when it mounts, written back as the user changes it.
  let lanePrefs: BastionLanePrefs = {}

  const lead = createMemo(() => {
    const f = fleet()
    return f && pickLead(f, pinned())
  })
  const shown = createMemo(() => {
    const l = lead()
    return l && withCommands(l, showCommands())
  })
  const view = createMemo(() => {
    const l = shown()
    return l && toFleetView(l, history())
  })
  const lanes = createMemo(() => {
    const l = shown()
    return l && toLanesView(history(), l)
  })
  const split = createMemo(() => splitLeads(fleet() ?? { leads: [] }))

  let saveTimer: ReturnType<typeof setTimeout> | undefined
  let saved = ''
  const persist = () => {
    clearTimeout(saveTimer)
    saveTimer = setTimeout(() => {
      if (!storageOk) return
      const json = JSON.stringify({ lanes: lanePrefs, showCommands: showCommands(), history: history() } satisfies Prefs)
      if (json === saved) return
      saved = json
      Promise.resolve()
        .then(() => orca.storage.set(STORAGE_KEY, JSON.parse(json)))
        .catch(() => {
          storageOk = false
        })
    }, SAVE_MS)
  }

  const ready = loadPrefs().then((prefs) => {
    lanePrefs = prefs.lanes
    setShowCommands(prefs.showCommands)
    setHistory((h) => ({ ...prefs.history, ...h }))
    saved = JSON.stringify(prefs)
  })

  let busy = false
  let beamTimer: ReturnType<typeof setTimeout> | undefined
  const poll = async () => {
    if (busy || (document.hidden && fleet())) return
    busy = true
    try {
      const at = Date.now()
      const read: Fleet = await orca.plugin.request('fleet.get')
      await ready
      const previous = fleet()
      const next = previous ? remember(previous, read, at) : read
      setFleet(next)
      setHistory((h) => trimHistory(recordLanes(h, next, at), next))
      persist()
      // A manual pick lasts until the user goes to another workspace (or its lead is gone).
      const moved = previous !== undefined && previous.here?.id !== next.here?.id
      if (moved || !next.leads.some((l) => l.id === pinned())) setPinned(undefined)
      const picked = pickLead(next, pinned())
      const fresh = previous && picked ? detectBeams(previous, next, picked.id) : []
      if (fresh.length > 0) {
        setBeams(fresh)
        clearTimeout(beamTimer)
        beamTimer = setTimeout(() => setBeams([]), BEAM_MS)
      }
      setError(undefined)
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e))
    } finally {
      busy = false
    }
  }

  // shortcut: polls the CLI every 3 s while visible, Orca has no fleet event; switch to a host event when one exists
  const pollTimer = setInterval(poll, POLL_MS)
  const clock = setInterval(() => setNow(Date.now()), 1000)
  document.addEventListener('visibilitychange', poll)
  onCleanup(() => {
    clearInterval(pollTimer)
    clearInterval(clock)
    clearTimeout(beamTimer)
    clearTimeout(saveTimer)
    document.removeEventListener('visibilitychange', poll)
  })
  // A badge shows the name without its plugin namespace; hovering it gives the full one.
  const fullName = (e: Element): string | undefined => {
    if (!e.matches('.bn-badge')) return undefined
    const id = e.closest<HTMLElement>('[data-bn-card]')?.dataset.bnCard
    const m = lead()?.members.find((x) => x.id === id)
    return m && m.name !== badge(m) && m.kind !== 'command' ? m.name : undefined
  }
  onMount(() => onCleanup(installTips(document.body, fullName)))
  void poll()

  const select = (id: string) => {
    setPinned(id)
    setBeams([])
  }

  return (
    <>
      <Show when={error()}>{(message) => <p class="fs-error" role="alert">{message()}</p>}</Show>
      <Show when={(fleet()?.leads.length ?? 0) > 0}>
        <LeadList
          live={split().live}
          finished={split().finished}
          selectedId={lead()?.id}
          pinned={pinned() !== undefined}
          commandCount={lead() ? commandCount(lead()!) : 0}
          showCommands={showCommands()}
          onSelect={select}
          onFollow={() => {
            setPinned(undefined)
            setBeams([])
          }}
          onToggleCommands={() => {
            setShowCommands((v) => !v)
            persist()
          }}
        />
      </Show>
      <Show
        when={shown()}
        fallback={
          <div class="fs-empty">
            <Show when={fleet()} fallback={<span>Loading agents…</span>}>
              {(f) => (
                <Show
                  when={f().leads.length > 0}
                  fallback={
                    <>
                      <span>No agents running</span>
                      <small>Start Claude Code or Codex in a workspace and it shows up here.</small>
                    </>
                  }
                >
                  <span>No agent in {f().here?.name ?? 'this workspace'}</span>
                  <small>Pick one above to see it here.</small>
                </Show>
              )}
            </Show>
          </div>
        }
      >
        {(current) => (
          <>
            <FleetPanel
              fleet={view()}
              lanes={lanes()}
              beams={beams()}
              now={now()}
              // Orca can switch workspaces but not focus one chat, so every card opens its lead's workspace.
              onOpen={() => {
                const selector = current().open
                if (selector === null) return
                orca.plugin.request('fleet.open', { selector }).catch((e: unknown) => setError(e instanceof Error ? e.message : String(e)))
              }}
              canOpen={() => current().open !== null}
              ui={ui}
              lanePrefs={lanePrefs}
              onLanePrefs={(p) => {
                lanePrefs = p
                persist()
              }}
            />
          </>
        )}
      </Show>
    </>
  )
}

render(() => <App />, document.getElementById('root')!)
