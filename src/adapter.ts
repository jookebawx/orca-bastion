// Orca's fleet domain -> Bastion's view model. Pure: no DOM, no Solid.
import type {
  AgentStatus,
  AgentView,
  Beam,
  FleetView,
  Handoff,
  Lane,
  LaneBlock,
  LanesView,
  ModelLabel
} from '../vendor/bastion/src/model/types'
import { waitingCount } from './fleet'
import type { Fleet, Lead, Member, Status } from './protocol'

// The one status table: Orca status -> Bastion status and the reason shown next to it.
const STATUS: Record<Status, { status: AgentStatus; detail?: string }> = {
  working: { status: 'running' },
  'needs-you': { status: 'waiting', detail: 'Needs you' },
  done: { status: 'done' },
  failed: { status: 'failed' },
  stopped: { status: 'unknown', detail: 'Stopped' },
  unknown: { status: 'unknown' }
}

/** "Needs you", plus what it waits on when Orca says. */
const detailOf = (status: Status, tool: string | null): string | undefined =>
  status === 'needs-you' && tool !== null ? `Needs you: ${tool}` : STATUS[status].detail

export const isLiveStatus = (s: Status): boolean => s === 'working' || s === 'needs-you'

const capitalize = (s: string): string => (s === '' ? s : s[0]!.toUpperCase() + s.slice(1))
const orUndefined = <T>(x: T | null): T | undefined => x ?? undefined

const PROVIDERS: { prefix: RegExp; id: string }[] = [
  { prefix: /^claude/, id: 'anthropic' },
  { prefix: /^(gpt|o\d|codex|chatgpt)/, id: 'openai' },
  { prefix: /^gemini|^gemma/, id: 'google' },
  { prefix: /^grok/, id: 'xai' },
  { prefix: /^deepseek/, id: 'deepseek' },
  { prefix: /^(mistral|codestral|ministral|mixtral)/, id: 'mistral' },
  { prefix: /^(kimi|moonshot)/, id: 'moonshotai' },
  { prefix: /^(glm|zai)/, id: 'zai' },
  { prefix: /^llama/, id: 'meta' }
]
const PROVIDER_NAMES: Record<string, string> = {
  anthropic: 'Anthropic',
  openai: 'OpenAI',
  google: 'Google',
  xai: 'xAI',
  deepseek: 'DeepSeek',
  mistral: 'Mistral',
  moonshotai: 'Moonshot AI',
  zai: 'Z.ai',
  meta: 'Meta',
  opencode: 'OpenCode'
}
const ACRONYMS = new Set(['gpt'])

/** "claude-sonnet-5-5-20260101" -> "Claude Sonnet 5.5": a date suffix goes, adjacent numbers become a version. */
function readableModel(id: string): string {
  const parts = id.replace(/-\d{8}$/, '').split('-').filter(Boolean)
  const words: string[] = []
  for (const part of parts) {
    const last = words.at(-1)
    if (/^\d+$/.test(part) && last !== undefined && /^\d+(\.\d+)*$/.test(last)) words[words.length - 1] = `${last}.${part}`
    else words.push(part)
  }
  return words.map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : /\d/.test(w) ? w : capitalize(w))).join(' ')
}

function label(providerID: string, modelID: string, name: string): ModelLabel {
  return { providerID, modelID, providerName: PROVIDER_NAMES[providerID] ?? providerID, name }
}

function memberModel(id: string | null): ModelLabel | undefined {
  if (id === null) return undefined
  const [first = id, ...rest] = id.split('/')
  const bare = rest.length > 0 ? rest.join('/') : id
  const known = PROVIDERS.find((p) => p.prefix.test(bare.toLowerCase()))
  return label(known?.id ?? first, id, readableModel(bare))
}

// Orca does not report a lead's model, so the label names the product it runs.
const LEAD_MODELS: Record<string, { provider: string; name: string }> = {
  claude: { provider: 'anthropic', name: 'Claude Code' },
  codex: { provider: 'openai', name: 'Codex' },
  opencode: { provider: 'opencode', name: 'OpenCode' }
}

function leadModel(kind: string): ModelLabel | undefined {
  const known = LEAD_MODELS[kind]
  return known && label(known.provider, kind, known.name)
}

type Base = Pick<AgentView, 'effort' | 'tokens' | 'cost' | 'context' | 'lines' | 'errorKind'>
// Orca exposes none of these; they stay absent rather than faked.
const NOT_REPORTED: Base = {
  effort: undefined,
  tokens: undefined,
  cost: undefined,
  context: undefined,
  lines: undefined,
  errorKind: undefined
}

// A second line that only repeats the title says nothing new.
const key = (s: string): string => s.replace(/…$/, '').trim().slice(0, 60)
const extra = (title: string | null, task: string | null): string | undefined =>
  task === null || (title !== null && key(title) === key(task)) ? undefined : task

/** Earliest sign the run began: its own state start, a live member's start, or its open lane block. */
export function runStart(lead: Lead, history: LaneHistory = {}): number | undefined {
  const last = history[lead.id]?.at(-1)
  const open = last?.end === undefined ? last?.start : undefined
  const starts = [lead.since, open, ...lead.members.filter((m) => isLiveStatus(m.status)).map((m) => m.startedAt)]
  const known = starts.filter((t): t is number => typeof t === 'number')
  return known.length > 0 ? Math.min(...known) : undefined
}

function rootView(lead: Lead, history: LaneHistory): AgentView {
  const s = STATUS[lead.status]
  return {
    ...NOT_REPORTED,
    sessionID: lead.id,
    agent: capitalize(lead.agent),
    title: lead.title,
    model: leadModel(lead.agent),
    status: s.status,
    statusDetail: detailOf(lead.status, lead.activity),
    activity: orUndefined(lead.activity),
    task: extra(lead.title, lead.task),
    taskText: orUndefined(lead.task),
    startedAt: runStart(lead, history),
    endedAt: undefined,
    current: false
  }
}

/** "pstack:poteto-agent" -> "poteto-agent": the plugin namespace is noise on a badge. */
export const shortName = (name: string): string => name.replace(/^[^:\s]+:(?=\S)/, '')
export const badge = (m: Member): string => (m.kind === 'command' ? 'Command' : shortName(m.name))

function memberView(m: Member): AgentView {
  const s = STATUS[m.status]
  return {
    ...NOT_REPORTED,
    sessionID: m.id,
    agent: badge(m),
    // The task is the title; the second line keeps only what the task does not say.
    title: orUndefined(m.task),
    model: memberModel(m.model),
    status: s.status,
    statusDetail: detailOf(m.status, m.activity),
    activity: orUndefined(m.activity),
    task: undefined,
    taskText: orUndefined(m.task),
    startedAt: orUndefined(m.startedAt),
    endedAt: orUndefined(m.endedAt),
    current: false
  }
}

export function toFleetView(lead: Lead, history: LaneHistory = {}): FleetView {
  const live = lead.members.filter((m) => isLiveStatus(m.status))
  const rest = lead.members.filter((m) => !isLiveStatus(m.status))
  return {
    root: rootView(lead, history),
    active: [...live].sort((a, b) => (a.startedAt ?? Number.MAX_SAFE_INTEGER) - (b.startedAt ?? Number.MAX_SAFE_INTEGER)).map(memberView),
    inactive: [...rest].sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0)).map(memberView),
    totalCost: undefined,
    totalTokens: undefined
  }
}

export const LABEL_MAX = 48
/** One short line: a label is a hint, the full text stays in `text` for the tooltip. */
export function clipLabel(text: string | undefined): string | undefined {
  const line = text?.split('\n', 1)[0]?.trim()
  return line === undefined ? undefined : line.length > LABEL_MAX ? `${line.slice(0, LABEL_MAX - 1)}…` : line
}

/** Plain and serialisable: Orca keeps no history, so the panel records one while it is open. */
export interface LaneHistory {
  [sessionID: string]: LaneBlock[]
}

interface Session {
  id: string
  status: Status
  startedAt: number | null
  endedAt: number | null
  label: string | null
}

const sessionsOf = (lead: Lead): Session[] => [
  { id: lead.id, status: lead.status, startedAt: runStart(lead) ?? null, endedAt: null, label: lead.task },
  ...lead.members.map((m) => ({ id: m.id, status: m.status, startedAt: m.startedAt, endedAt: m.endedAt, label: m.task }))
]

function advance(blocks: readonly LaneBlock[], s: Session, now: number): LaneBlock[] {
  const last = blocks.at(-1)
  const open = last !== undefined && last.end === undefined
  const { status } = STATUS[s.status]
  if (isLiveStatus(s.status)) {
    if (open) return last.status === status ? [...blocks] : [...blocks.slice(0, -1), { ...last, status }]
    // Blocks never overlap, so a restart cannot begin before the previous block ended.
    const start = Math.max(s.startedAt ?? now, last?.end ?? 0)
    const text = orUndefined(s.label)
    return [...blocks, { id: `${s.id}:${start}`, start, end: undefined, status, label: clipLabel(text), text }]
  }
  if (!open) return [...blocks]
  return [...blocks.slice(0, -1), { ...last, end: Math.max(s.endedAt ?? now, last.start), status }]
}

/** Folds one snapshot into the history; a session that left the fleet has its open block closed. */
export function recordLanes(history: LaneHistory, fleet: Fleet, now: number): LaneHistory {
  const next: LaneHistory = {}
  const seen = new Set<string>()
  for (const lead of fleet.leads) {
    for (const s of sessionsOf(lead)) {
      seen.add(s.id)
      next[s.id] = advance(history[s.id] ?? [], s, now)
    }
  }
  for (const [id, blocks] of Object.entries(history)) {
    if (seen.has(id)) continue
    const last = blocks.at(-1)
    next[id] =
      last !== undefined && last.end === undefined
        ? [...blocks.slice(0, -1), { ...last, end: Math.max(now, last.start), status: 'unknown' }]
        : blocks
  }
  return next
}

export function toLanesView(history: LaneHistory, lead: Lead): LanesView {
  const lane = (id: string, agent: string, title: string | undefined, root: boolean): Lane => ({
    sessionID: id,
    agent,
    title,
    root,
    blocks: history[id] ?? []
  })
  const members = lead.members
    .map((m) => lane(m.id, badge(m), orUndefined(m.task), false))
    .filter((l) => l.blocks.length > 0)
    .sort((a, b) => a.blocks[0]!.start - b.blocks[0]!.start)
  const lanes = [lane(lead.id, capitalize(lead.agent), lead.title, true), ...members]
  const handoffs = members.map((l): Handoff => {
    const first = l.blocks[0]!
    return { id: `delegate:${l.sessionID}`, childID: l.sessionID, at: first.start, blockID: first.id, kind: 'delegate' }
  })
  const starts = lanes.flatMap((l) => l.blocks.map((b) => b.start))
  return { lanes, handoffs, from: starts.length > 0 ? Math.min(...starts) : undefined }
}

/** Observed transitions only: a member that just went live gets `out`, one that just finished or vanished `in`. */
export function detectBeams(previous: Fleet, next: Fleet, leadId: string): Beam[] {
  const before = previous.leads.find((l) => l.id === leadId)
  const after = next.leads.find((l) => l.id === leadId)
  if (before === undefined || after === undefined) return []
  const was = new Map(before.members.map((m) => [m.id, m]))
  const beams: Beam[] = []
  for (const m of after.members) {
    const prior = was.get(m.id)
    const wasLive = prior !== undefined && isLiveStatus(prior.status)
    if (isLiveStatus(m.status) && !wasLive) beams.push({ id: `out:${m.id}:${m.startedAt ?? ''}`, sessionID: m.id, direction: 'out' })
    else if (!isLiveStatus(m.status) && wasLive) beams.push({ id: `in:${m.id}:${m.endedAt ?? ''}`, sessionID: m.id, direction: 'in' })
  }
  const now = new Set(after.members.map((m) => m.id))
  for (const m of before.members) {
    if (!now.has(m.id) && isLiveStatus(m.status)) beams.push({ id: `in:${m.id}:gone`, sessionID: m.id, direction: 'in' })
  }
  return beams
}

/** The pinned lead if it still exists, else the lead of the workspace on screen; none when that workspace has no agent. */
export function pickLead(fleet: Fleet, pinnedId: string | undefined): Lead | undefined {
  const pinned = fleet.leads.find((l) => l.id === pinnedId)
  if (pinned !== undefined) return pinned
  const order = (a: Lead, b: Lead) =>
    Number(isLiveStatus(b.status)) - Number(isLiveStatus(a.status)) ||
    Number(waitingCount(b) > 0) - Number(waitingCount(a) > 0) ||
    (b.since ?? 0) - (a.since ?? 0)
  // The workspace on screen decides, even when it has no agent: another workspace's agent never takes the panel over.
  // Orca names the workspace, not the chat in it, so among several the running one, then the most recent, is shown.
  const candidates = fleet.here ? fleet.leads.filter((l) => l.active) : fleet.leads
  return [...candidates].sort(order)[0]
}
