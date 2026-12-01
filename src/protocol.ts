// The panel <-> worker contract and the domain types both sides share.
export type Status = 'working' | 'needs-you' | 'done' | 'failed' | 'stopped' | 'unknown'

export interface Member {
  id: string
  kind: 'subagent' | 'command' | 'worker' // in-process subagent, its background command, or Orca orchestration worker
  name: string
  task: string | null
  model: string | null
  status: Status
  activity: string | null // current tool
  startedAt: number | null
  endedAt: number | null // set when it finished or vanished
}

export interface Lead {
  id: string
  agent: string
  title: string
  workspace: string
  task: string | null
  lastMessage: string | null
  status: Status
  activity: string | null
  since: number | null
  /** Its workspace is the one Orca shows right now. */
  active: boolean
  /** Selector `orca worktree activate` takes for this lead's workspace; null when Orca cannot switch to it. */
  open: string | null
  members: Member[]
}

export interface Fleet {
  leads: Lead[]
  /** The workspace Orca shows right now, whether or not it has agents; absent when it shows none. */
  here?: { id: string; name: string } | null
}

declare module 'orca' {
  interface PluginRequests {
    /** One snapshot of every lead agent, read from `orca worktree ps`. */
    'fleet.get': { output: Fleet }
    /** Switches Orca's window to the workspace a `Lead.open` selector names. */
    'fleet.open': { input: { selector: string }; output: { opened: true } }
  }
}
