// What the panel remembers between sessions. The boundary parser: stored data may be old, hand-edited or garbage.
import type { AgentStatus, LaneBlock } from '../vendor/bastion/src/model/types'
import type { LaneHistory } from './adapter'
import type { Fleet } from './protocol'

export const STORAGE_KEY = 'prefs.v1'
export const MAX_BLOCKS = 50

export interface LanePrefs {
  open?: boolean
  height?: number
  scale?: 'fit' | 'detail'
}
export interface Prefs {
  lanes: LanePrefs
  showCommands: boolean
  history: LaneHistory
}

export const defaultPrefs = (): Prefs => ({ lanes: {}, showCommands: false, history: {} })

const STATUSES = new Set<string>(['running', 'waiting', 'done', 'failed', 'unknown'] satisfies AgentStatus[])
const isObj = (x: unknown): x is Record<string, unknown> => typeof x === 'object' && x !== null && !Array.isArray(x)
const finite = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x)
const optStr = (x: unknown): string | undefined => (typeof x === 'string' ? x : undefined)

function parseBlock(x: unknown): LaneBlock | undefined {
  if (!isObj(x) || typeof x.id !== 'string' || !finite(x.start) || typeof x.status !== 'string' || !STATUSES.has(x.status)) return undefined
  if (x.end !== undefined && x.end !== null && !finite(x.end)) return undefined
  return {
    id: x.id,
    start: x.start,
    end: finite(x.end) ? x.end : undefined,
    status: x.status as AgentStatus,
    label: optStr(x.label),
    text: optStr(x.text)
  }
}

export function parsePrefs(raw: unknown): Prefs {
  const prefs = defaultPrefs()
  if (!isObj(raw)) return prefs
  if (isObj(raw.lanes)) {
    const { open, height, scale } = raw.lanes
    if (typeof open === 'boolean') prefs.lanes.open = open
    if (finite(height) && height > 0) prefs.lanes.height = height
    if (scale === 'fit' || scale === 'detail') prefs.lanes.scale = scale
  }
  prefs.showCommands = raw.showCommands === true
  if (isObj(raw.history)) {
    for (const [id, blocks] of Object.entries(raw.history)) {
      if (!Array.isArray(blocks)) continue
      const kept = blocks.flatMap((b) => parseBlock(b) ?? []).slice(-MAX_BLOCKS)
      if (kept.length > 0) prefs.history[id] = kept
    }
  }
  return prefs
}

/** Drops sessions whose lead is gone and keeps the newest blocks of the rest. */
export function trimHistory(history: LaneHistory, fleet: Fleet): LaneHistory {
  const ids = new Set(fleet.leads.flatMap((l) => [l.id, ...l.members.map((m) => m.id)]))
  const next: LaneHistory = {}
  for (const [id, blocks] of Object.entries(history)) if (ids.has(id)) next[id] = blocks.slice(-MAX_BLOCKS)
  return next
}
