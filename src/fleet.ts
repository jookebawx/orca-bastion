import type { Fleet, Lead, Member, Status } from './protocol'

type Raw = Record<string, unknown>

const isObj = (x: unknown): x is Raw => typeof x === 'object' && x !== null && !Array.isArray(x)
const str = (x: unknown): string | null => (typeof x === 'string' && x !== '' ? x : null)
const num = (x: unknown): number | null => (typeof x === 'number' && Number.isFinite(x) ? x : null)
const clip = (s: string | null, max: number): string | null =>
  s === null ? null : s.length > max ? `${s.slice(0, max - 1)}…` : s

const LIVE_STATE: Record<string, Status> = {
  working: 'working',
  blocked: 'needs-you',
  waiting: 'needs-you'
}
// A finished agent's outcome; a missing outcome counts as success, any other one as stopped.
// Leads report success/failure, subagents succeeded/failed.
const OUTCOME: Record<string, Status> = { success: 'done', succeeded: 'done', failure: 'failed', failed: 'failed' }

function statusOf(state: unknown, outcome: unknown, interrupted: boolean): Status {
  if (typeof state !== 'string') return 'unknown'
  if (state in LIVE_STATE) return LIVE_STATE[state]
  if (state !== 'done') return 'unknown'
  if (interrupted) return 'stopped'
  return typeof outcome === 'string' ? (OUTCOME[outcome] ?? 'stopped') : 'done'
}

const isLive = (s: Status): boolean => s === 'working' || s === 'needs-you'

function activityOf(toolName: unknown, toolInput: unknown): string | null {
  const tool = str(toolName)
  if (tool === null) return null
  const input = typeof toolInput === 'string' ? toolInput : toolInput == null ? '' : JSON.stringify(toolInput)
  return clip(input ? `${tool} ${input}` : tool, 100)
}

function parseSubagent(raw: unknown): Member | null {
  if (!isObj(raw)) return null
  const id = str(raw.id)
  if (id === null) return null
  const op = isObj(raw.operation) ? raw.operation : {}
  const kind = raw.kind === 'command' ? 'command' : 'subagent'
  const status = statusOf(raw.state, raw.outcome, false)
  return {
    id,
    kind,
    name: clip(str(raw.name) ?? str(raw.agentType) ?? kind, 80)!,
    task: clip(str(raw.description), 300),
    model: str(raw.model),
    status,
    activity: activityOf(op.toolName, null),
    startedAt: num(raw.firstObservedAt),
    // Orca keeps a settled subagent listed for a while before dropping it.
    endedAt: num(raw.settledAt) ?? (isLive(status) || status === 'unknown' ? null : num(raw.observedAt))
  }
}

interface Parsed {
  lead: Lead
  parent: string | null
  paneKey: string
}

function parseAgent(raw: unknown, workspace: string, open: string | null, active: boolean): Parsed | null {
  if (!isObj(raw)) return null
  const paneKey = str(raw.paneKey)
  if (paneKey === null) return null
  const main = isObj(raw.mainAgent) ? raw.mainAgent : {}
  const status = statusOf(raw.state, main.outcome, raw.interrupted === true)
  const agent = str(raw.agentType) ?? 'agent'
  const children = Array.isArray(raw.children) ? raw.children : []
  return {
    paneKey,
    parent: str(raw.parentPaneKey),
    lead: {
      id: paneKey,
      agent,
      title: clip(str(raw.conversationName) ?? str(raw.taskTitle) ?? str(raw.displayName) ?? str(raw.prompt) ?? agent, 80)!,
      workspace,
      task: clip(str(raw.taskTitle) ?? str(raw.prompt), 300),
      lastMessage: clip(str(raw.lastAssistantMessage), 300),
      status,
      activity: activityOf(raw.toolName, raw.toolInput),
      since: num(raw.stateStartedAt),
      active,
      open,
      members: children.flatMap((c) => parseSubagent(c) ?? [])
    }
  }
}

/** The one boundary parser for `orca worktree ps --json`: a bad agent is skipped, a bad root throws. */
export function parseFleet(raw: unknown): Fleet {
  const worktrees = isObj(raw) && isObj(raw.result) ? raw.result.worktrees : undefined
  if (!Array.isArray(worktrees)) throw new Error('Unexpected `orca worktree ps --json` output: no result.worktrees list')
  const parsed = worktrees.flatMap((w) => {
    if (!isObj(w) || !Array.isArray(w.agents)) return []
    const workspace = str(w.displayName) ?? str(w.repo) ?? 'workspace'
    // `orca worktree activate` refuses folder workspaces.
    const open = w.workspaceKind !== 'folder-workspace' && isObj(w.address) ? str(w.address.worktree) : null
    return w.agents.flatMap((a) => parseAgent(a, workspace, open, w.isActive === true) ?? [])
  })
  const byKey = new Map(parsed.map((p) => [p.paneKey, p.lead]))
  const leads: Lead[] = []
  for (const p of parsed) {
    const parent = p.parent === null || p.parent === p.paneKey ? undefined : byKey.get(p.parent)
    if (!parent) {
      leads.push(p.lead)
      continue
    }
    parent.members.push({
      id: p.paneKey,
      kind: 'worker',
      name: p.lead.title,
      task: p.lead.task,
      model: null,
      status: p.lead.status,
      activity: p.lead.activity,
      startedAt: p.lead.since,
      endedAt: isLive(p.lead.status) ? null : p.lead.since
    })
  }
  const shown = worktrees.find((w) => isObj(w) && w.isActive === true)
  const name = isObj(shown) ? (str(shown.displayName) ?? str(shown.repo) ?? 'workspace') : null
  return { leads, here: isObj(shown) && name !== null ? { id: str(shown.worktreeId) ?? name, name } : null }
}

const MAX_FINISHED = 20

/** Folds a fresh snapshot into what was known: a subagent that vanished stays as done, ended at `now`. */
export function remember(previous: Fleet, next: Fleet, now: number): Fleet {
  const before = new Map(previous.leads.map((l) => [l.id, l]))
  return {
    ...next,
    leads: next.leads.map((lead) => {
      const prior = before.get(lead.id)
      if (!prior) return lead
      const current = new Set(lead.members.map((m) => m.id))
      const gone = prior.members
        .filter((m) => m.kind !== 'worker' && !current.has(m.id))
        .map((m): Member => (m.endedAt === null ? { ...m, status: 'done', activity: null, endedAt: now } : m))
        .sort((a, b) => (b.endedAt ?? 0) - (a.endedAt ?? 0))
        .slice(0, MAX_FINISHED)
      return { ...lead, members: [...lead.members, ...gone] }
    })
  }
}

export function summarize(fleet: Fleet): { working: number; needsYou: number } {
  const count = (s: Status) => fleet.leads.filter((l) => l.status === s).length
  return { working: count('working'), needsYou: count('needs-you') }
}

export const isLiveMember = (m: Member): boolean => m.endedAt === null
export const isActiveLead = (l: Lead): boolean => isLive(l.status) || l.members.some(isLiveMember)

/** Agents of this lead, itself included, that wait for the user. */
export const waitingCount = (l: Lead): number => Number(l.status === 'needs-you') + l.members.filter((m) => m.status === 'needs-you').length

/** When the lead's wait began. Orca gives a member no state start, so its own start stands in; unknown sorts last. */
export function waitingSince(l: Lead): number {
  const times = [l.status === 'needs-you' ? l.since : null, ...l.members.filter((m) => m.status === 'needs-you').map((m) => m.startedAt)]
  return Math.min(Infinity, ...times.filter((t): t is number => t !== null))
}

/** Leads that wait for the user, the longest wait first. */
export const needsYouLeads = (fleet: Fleet): Lead[] =>
  fleet.leads.filter((l) => waitingCount(l) > 0).sort((a, b) => waitingSince(a) - waitingSince(b))

export const needsYouCount = (fleet: Fleet): number => fleet.leads.reduce((n, l) => n + waitingCount(l), 0)

export const needsYouText = (n: number): string => `${n} ${n === 1 ? 'needs' : 'need'} you`

/** The workspace to open for "go to the agent that needs me": the longest wait Orca can switch to. */
export const goToTarget = (fleet: Fleet): Lead | undefined => needsYouLeads(fleet).find((l) => l.open !== null)

/** Rows of the lead list: leads with anything running (waiting first, then newest) and the rest. */
export function splitLeads(fleet: Fleet): { live: Lead[]; finished: Lead[] } {
  const live = fleet.leads.filter(isActiveLead)
  const waiting = needsYouLeads({ leads: live })
  const rest = live.filter((l) => !waiting.includes(l)).sort((a, b) => (b.since ?? 0) - (a.since ?? 0))
  return { live: [...waiting, ...rest], finished: fleet.leads.filter((l) => !isActiveLead(l)) }
}

export const commandCount = (l: Lead): number => l.members.filter((m) => m.kind === 'command').length

/** Background commands are noise: a lead shows them only when asked. */
export const withCommands = (l: Lead, show: boolean): Lead => (show || commandCount(l) === 0 ? l : { ...l, members: l.members.filter((m) => m.kind !== 'command') })
