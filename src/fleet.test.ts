import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { cliNames } from './cli'
import { commandCount, goToTarget, needsYouCount, needsYouLeads, needsYouText, parseFleet, remember, splitLeads, waitingCount, withCommands } from './fleet'
import { MAX_BLOCKS, defaultPrefs, parsePrefs, trimHistory } from './prefs'
import type { Fleet, Lead, Member } from './protocol'

test('the bundled CLI is looked up under its per-platform name', () => {
  assert.deepEqual(cliNames('win32'), ['orca.exe'])
  assert.deepEqual(cliNames('darwin'), ['orca'])
  assert.deepEqual(cliNames('linux'), ['orca-ide', 'orca'])
})

const real = JSON.parse(readFileSync(new URL('./fixtures/ps.json', import.meta.url), 'utf8'))

const agent = (paneKey: string, extra: object = {}) => ({
  paneKey,
  parentPaneKey: null,
  state: 'working',
  agentType: 'claude',
  conversationName: paneKey,
  children: [],
  ...extra
})
const world = (...agents: unknown[]) => ({ result: { worktrees: [{ displayName: 'ws', agents }] } })

test('parses the real capture', () => {
  const { leads } = parseFleet(real)
  assert.equal(leads.length, 8)
  assert.ok(leads.filter((l) => l.agent === 'codex').length >= 2)
  const busy = leads.find((l) => l.status === 'working')
  assert.equal(busy?.members.length, 2)
  assert.deepEqual(
    busy?.members.map((m) => [m.kind, m.status, m.name, m.model, m.activity]),
    [
      ['subagent', 'working', 'pstack:poteto-agent', 'claude-sonnet-5-5', 'Bash'],
      ['subagent', 'working', 'pstack:poteto-agent', 'claude-sonnet-5-5', 'Bash']
    ]
  )
  assert.equal(leads.filter((l) => l.status === 'stopped').length, 1)
})

test('SYNTHETIC: an agent with a matching parentPaneKey becomes a worker member', () => {
  const { leads } = parseFleet(
    world(agent('lead'), agent('w1', { parentPaneKey: 'lead', toolName: 'Edit', toolInput: 'a.ts' }), agent('orphan', { parentPaneKey: 'nope' }))
  )
  assert.deepEqual(leads.map((l) => l.id), ['lead', 'orphan'])
  assert.equal(leads[0].members[0].kind, 'worker')
  assert.equal(leads[0].members[0].activity, 'Edit a.ts')
})

// Shapes copied from a live `worktree ps` read (ids shortened).
test('a settled subagent is finished with its outcome, and a background command is its own kind', () => {
  const settled = { id: 's', kind: 'agent', name: 'Explore', state: 'done', membership: 'settled', outcome: 'succeeded', firstObservedAt: 1, observedAt: 9, settledAt: 9 }
  const failed = { ...settled, id: 'f', outcome: 'failed' }
  const command = { id: 'c', kind: 'command', description: 'pnpm test', state: 'working', membership: 'live', firstObservedAt: 2, observedAt: 3 }
  const [lead] = parseFleet(world(agent('a', { children: [settled, failed, command] }))).leads
  assert.deepEqual(
    lead.members.map((m) => [m.kind, m.name, m.status, m.endedAt]),
    [
      ['subagent', 'Explore', 'done', 9],
      ['subagent', 'Explore', 'failed', 9],
      ['command', 'command', 'working', null]
    ]
  )
})

test('a lead carries the selector that opens its workspace, except in a folder workspace', () => {
  const worktree = (workspaceKind: string, selector: string) => ({ displayName: 'ws', workspaceKind, address: { worktree: selector }, agents: [agent(selector)] })
  const { leads } = parseFleet({ result: { worktrees: [worktree('git', 'id:abc::C:/repo'), worktree('folder-workspace', 'folder:xyz')] } })
  assert.deepEqual(leads.map((l) => l.open), ['id:abc::C:/repo', null])
  assert.ok(parseFleet(real).leads.every((l) => l.open !== null))
})

test('maps states and skips malformed agents', () => {
  const { leads } = parseFleet(
    world(
      agent('a', { state: 'blocked' }),
      agent('b', { state: 'done', mainAgent: { outcome: 'failure' } }),
      agent('c', { state: 'zzz' }),
      { nope: true },
      'junk'
    )
  )
  assert.deepEqual(leads.map((l) => l.status), ['needs-you', 'failed', 'unknown'])
})

test('remember keeps a vanished subagent as done and drops it with its lead', () => {
  const busy = parseFleet(real)
  const lead = busy.leads.find((l) => l.status === 'working')!
  const after: Fleet = { leads: [{ ...lead, members: lead.members.slice(1) }] }
  const kept = remember(busy, after, 123).leads[0].members
  assert.equal(kept.length, 2)
  assert.equal(kept[1].status, 'done')
  assert.equal(kept[1].endedAt, 123)
  assert.equal(remember(busy, { leads: [] }, 123).leads.length, 0)
})

test('a malformed root throws a clear error', () => {
  assert.throws(() => parseFleet({ ok: false }), /result\.worktrees/)
})

const lead = (id: string, extra: Partial<Lead> = {}): Lead => ({
  id,
  agent: 'claude',
  title: id,
  workspace: `ws-${id}`,
  task: null,
  lastMessage: null,
  status: 'working',
  activity: null,
  since: 100,
  active: false,
  open: `sel-${id}`,
  members: [],
  ...extra
})
const sub = (id: string, extra: Partial<Member> = {}): Member => ({
  id,
  kind: 'subagent',
  name: 'Explore',
  task: null,
  model: null,
  status: 'working',
  activity: null,
  startedAt: 10,
  endedAt: null,
  ...extra
})

test('Lead.active follows the worktree isActive flag', () => {
  const wt = (isActive: unknown) => ({ displayName: 'ws', isActive, agents: [agent(String(isActive))] })
  const { leads } = parseFleet({ result: { worktrees: [wt(true), wt(false), wt(undefined)] } })
  assert.deepEqual(leads.map((l) => l.active), [true, false, false])
})

test('the fleet names the workspace on screen even when it has no agent, and remember keeps it', () => {
  const raw = { result: { worktrees: [{ displayName: 'busy', agents: [agent('a')] }, { displayName: 'empty', worktreeId: 'wt-2', isActive: true, agents: [] }] } }
  const fleet = parseFleet(raw)
  assert.deepEqual(fleet.here, { id: 'wt-2', name: 'empty' })
  assert.deepEqual(remember(fleet, fleet, 1).here, { id: 'wt-2', name: 'empty' })
  assert.equal(parseFleet(real).here, null)
})

test('needs-you: counts agents, ranks the longest wait first, targets a workspace Orca can open', () => {
  const fleet: Fleet = {
    leads: [
      lead('busy'),
      lead('late', { status: 'needs-you', since: 900 }),
      lead('early', { status: 'working', members: [sub('s', { status: 'needs-you', startedAt: 50 }), sub('t', { status: 'needs-you', startedAt: 60 })] }),
      lead('folder', { status: 'needs-you', since: 1, open: null })
    ]
  }
  assert.equal(waitingCount(fleet.leads[2]), 2)
  assert.equal(needsYouCount(fleet), 4)
  assert.deepEqual(needsYouLeads(fleet).map((l) => l.id), ['folder', 'early', 'late'])
  assert.equal(goToTarget(fleet)!.id, 'early')
  assert.equal(goToTarget({ leads: [fleet.leads[0], fleet.leads[3]] }), undefined)
  assert.equal(needsYouCount({ leads: [fleet.leads[0]] }), 0)
  assert.equal(needsYouText(1), '1 needs you')
  assert.equal(needsYouText(2), '2 need you')
})

test('splitLeads: waiting leads first, then newest, finished apart', () => {
  const { live, finished } = splitLeads({
    leads: [lead('old', { since: 1 }), lead('new', { since: 9 }), lead('wait', { status: 'needs-you', since: 5 }), lead('end', { status: 'done' })]
  })
  assert.deepEqual(live.map((l) => l.id), ['wait', 'new', 'old'])
  assert.deepEqual(finished.map((l) => l.id), ['end'])
})

test('background commands are hidden unless asked for', () => {
  const l = lead('l', { members: [sub('a'), sub('c', { kind: 'command' })] })
  assert.equal(commandCount(l), 1)
  assert.deepEqual(withCommands(l, false).members.map((m) => m.id), ['a'])
  assert.deepEqual(withCommands(l, true).members.map((m) => m.id), ['a', 'c'])
})

test('parsePrefs falls back to defaults on malformed data and keeps what is valid', () => {
  assert.deepEqual(parsePrefs(null), defaultPrefs())
  assert.deepEqual(parsePrefs('junk'), defaultPrefs())
  assert.deepEqual(parsePrefs({ lanes: { open: 'yes', height: -4, scale: 'huge' }, showCommands: 1, history: [] }), defaultPrefs())
  const good = { id: 'a:1', start: 1, end: 2, status: 'done', label: 'x', text: 'y' }
  const prefs = parsePrefs({
    lanes: { open: false, height: 150, scale: 'fit' },
    showCommands: true,
    history: { a: [good, { id: 3 }, 'bad', { ...good, status: 'weird' }, { ...good, id: 'a:2', end: 'soon' }], b: 'nope' }
  })
  assert.deepEqual(prefs.lanes, { open: false, height: 150, scale: 'fit' })
  assert.equal(prefs.showCommands, true)
  assert.deepEqual(prefs.history, { a: [good] })
})

test('history keeps at most 50 blocks per session and drops sessions whose lead is gone', () => {
  const blocks = Array.from({ length: 80 }, (_, i) => ({ id: `a:${i}`, start: i, end: i + 1, status: 'done' as const, label: undefined, text: undefined }))
  const stored = parsePrefs({ history: { a: blocks, m: blocks.slice(0, 2), gone: blocks.slice(0, 2) } }).history
  assert.equal(stored.a.length, MAX_BLOCKS)
  assert.equal(stored.a[0].id, 'a:30')
  const trimmed = trimHistory({ a: blocks, m: blocks.slice(0, 2), gone: blocks.slice(0, 2) }, { leads: [lead('a', { members: [sub('m')] })] })
  assert.deepEqual(Object.keys(trimmed), ['a', 'm'])
  assert.equal(trimmed.a.length, MAX_BLOCKS)
})
