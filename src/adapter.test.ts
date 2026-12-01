import { assert, test } from 'orca/testing'
import { readFileSync } from 'node:fs'
import { LABEL_MAX, clipLabel, detectBeams, pickLead, recordLanes, runStart, shortName, toFleetView, toLanesView, type LaneHistory } from './adapter'
import { parseFleet } from './fleet'
import type { Fleet, Lead, Member, Status } from './protocol'

const real = parseFleet(JSON.parse(readFileSync(new URL('./fixtures/ps.json', import.meta.url), 'utf8')))
const liveLead = real.leads.find((l) => l.status === 'working' && l.members.length === 2)!

const member = (id: string, extra: Partial<Member> = {}): Member => ({
  id,
  kind: 'subagent',
  name: 'Explore',
  task: `task ${id}`,
  model: null,
  status: 'working',
  activity: null,
  startedAt: 1000,
  endedAt: null,
  ...extra
})
const lead = (id: string, extra: Partial<Lead> = {}): Lead => ({
  id,
  agent: 'claude',
  title: id,
  workspace: 'ws',
  task: 'lead task',
  lastMessage: null,
  status: 'working',
  activity: null,
  since: 100,
  active: false,
  open: null,
  members: [],
  ...extra
})
const fleetOf = (...leads: Lead[]): Fleet => ({ leads })

test('toFleetView: real lead keeps live members active and shows no numbers Orca lacks', () => {
  const view = toFleetView(liveLead)
  assert.equal(view.root.sessionID, liveLead.id)
  assert.equal(view.root.agent, 'Claude')
  assert.equal(view.root.status, 'running')
  assert.equal(view.active.length, 2)
  assert.equal(view.inactive.length, 0)
  for (const a of [view.root, ...view.active]) {
    assert.equal(a.tokens, undefined)
    assert.equal(a.cost, undefined)
    assert.equal(a.context, undefined)
    assert.equal(a.lines, undefined)
    assert.equal(a.current, false)
  }
  assert.equal(view.totalCost, undefined)
  assert.equal(view.totalTokens, undefined)
  assert.equal(view.active[0]!.agent, 'poteto-agent')
})

test('toFleetView: active oldest first, inactive most recently ended first', () => {
  const view = toFleetView(
    lead('l', {
      members: [
        member('late', { startedAt: 300 }),
        member('early', { startedAt: 200 }),
        member('old', { status: 'done', endedAt: 500 }),
        member('recent', { status: 'failed', endedAt: 900 })
      ]
    })
  )
  assert.deepEqual(view.active.map((a) => a.sessionID), ['early', 'late'])
  assert.deepEqual(view.inactive.map((a) => a.sessionID), ['recent', 'old'])
})

test('toFleetView: status table', () => {
  const table: [Status, string, string | undefined][] = [
    ['working', 'running', undefined],
    ['needs-you', 'waiting', 'Needs you'],
    ['done', 'done', undefined],
    ['failed', 'failed', undefined],
    ['stopped', 'unknown', 'Stopped'],
    ['unknown', 'unknown', undefined]
  ]
  for (const [from, status, detail] of table) {
    const root = toFleetView(lead('l', { status: from })).root
    assert.equal(root.status, status)
    assert.equal(root.statusDetail, detail)
  }
})

test('toFleetView: member badges and model labels', () => {
  const view = toFleetView(
    lead('l', {
      members: [
        member('a', { model: 'claude-sonnet-5-5' }),
        member('b', { kind: 'command', name: 'npm test' }),
        member('c', { model: 'gpt-5.1-codex' }),
        member('d', { model: 'acme/zeta-9' })
      ]
    })
  )
  const by = Object.fromEntries([...view.active].map((a) => [a.sessionID, a]))
  assert.equal(by.a!.model?.providerID, 'anthropic')
  assert.equal(by.a!.model?.name, 'Claude Sonnet 5.5')
  assert.equal(by.b!.agent, 'Command')
  assert.equal(by.b!.model, undefined)
  assert.equal(by.c!.model?.providerID, 'openai')
  assert.equal(by.c!.model?.name, 'GPT 5.1 Codex')
  assert.equal(by.d!.model?.providerID, 'acme')
})

test('toFleetView: lead model names the product', () => {
  const claude = toFleetView(lead('c', { agent: 'claude' })).root
  const codex = toFleetView(lead('x', { agent: 'codex' })).root
  const other = toFleetView(lead('o', { agent: 'mystery' })).root
  assert.equal(claude.model?.providerID, 'anthropic')
  assert.equal(claude.model?.name, 'Claude Code')
  assert.equal(codex.agent, 'Codex')
  assert.equal(codex.model?.providerID, 'openai')
  assert.equal(codex.model?.name, 'Codex')
  assert.equal(other.model, undefined)
})

test('recordLanes: a live session opens a block, finishing closes it, going live again opens another', () => {
  const live = lead('l', { members: [member('m', { startedAt: 1000 })] })
  let h: LaneHistory = recordLanes({}, fleetOf(live), 2000)
  assert.equal(h.l!.length, 1)
  assert.equal(h.l![0]!.id, 'l:100')
  assert.equal(h.l![0]!.end, undefined)
  assert.equal(h.m![0]!.id, 'm:1000')
  assert.equal(h.m![0]!.status, 'running')

  const finished = lead('l', { status: 'done', members: [member('m', { status: 'done', endedAt: 3000 })] })
  h = recordLanes(h, fleetOf(finished), 4000)
  assert.equal(h.l![0]!.end, 4000)
  assert.equal(h.l![0]!.status, 'done')
  assert.equal(h.m![0]!.end, 3000)
  assert.equal(h.m![0]!.status, 'done')

  const again = lead('l', { since: 5000, members: [finished.members[0]!] })
  h = recordLanes(h, fleetOf(again), 5100)
  assert.equal(h.l!.length, 2)
  assert.equal(h.l![1]!.start, 5000)
  assert.equal(h.l![1]!.end, undefined)
  assert.equal(h.m!.length, 1)
})

test('recordLanes: a waiting lead keeps its block, only the status changes', () => {
  let h = recordLanes({}, fleetOf(lead('l')), 200)
  h = recordLanes(h, fleetOf(lead('l', { status: 'needs-you' })), 300)
  assert.equal(h.l!.length, 1)
  assert.equal(h.l![0]!.status, 'waiting')
})

test('recordLanes: a session that vanished is closed', () => {
  let h = recordLanes({}, fleetOf(lead('gone'), lead('stay')), 200)
  h = recordLanes(h, fleetOf(lead('stay')), 900)
  assert.equal(h.gone![0]!.end, 900)
  assert.equal(h.gone![0]!.status, 'unknown')
  assert.equal(h.stay![0]!.end, undefined)
})

test('toLanesView: root first, members by first start, one delegate handoff at each first block', () => {
  const l = lead('l', {
    members: [member('b', { startedAt: 3000 }), member('a', { startedAt: 2000 })]
  })
  const h = recordLanes({}, fleetOf(l), 4000)
  const view = toLanesView(h, l)
  assert.deepEqual(view.lanes.map((x) => x.sessionID), ['l', 'a', 'b'])
  assert.equal(view.lanes[0]!.root, true)
  assert.equal(view.handoffs.length, 2)
  const handoffA = view.handoffs.find((x) => x.childID === 'a')!
  assert.equal(handoffA.kind, 'delegate')
  assert.equal(handoffA.blockID, 'a:2000')
  assert.equal(handoffA.at, 2000)
  assert.equal(view.from, 100)
})

test('detectBeams: out when a member appears, in when it finishes or leaves, none when unchanged', () => {
  const before = fleetOf(lead('l', { members: [member('a')] }))
  const withB = fleetOf(lead('l', { members: [member('a'), member('b', { startedAt: 2000 })] }))
  assert.deepEqual(detectBeams(before, withB, 'l').map((b) => [b.sessionID, b.direction]), [['b', 'out']])
  assert.deepEqual(detectBeams(withB, withB, 'l'), [])

  const aDone = fleetOf(lead('l', { members: [member('a', { status: 'done', endedAt: 5000 })] }))
  assert.deepEqual(detectBeams(before, aDone, 'l').map((b) => [b.sessionID, b.direction]), [['a', 'in']])
  const aGone = fleetOf(lead('l'))
  assert.deepEqual(detectBeams(before, aGone, 'l').map((b) => [b.sessionID, b.direction]), [['a', 'in']])
  assert.deepEqual(detectBeams(before, withB, 'other'), [])
})

test('pickLead: with no workspace on screen, a valid pin, else a live lead, else the most recent', () => {
  const idle = lead('idle', { status: 'done', since: 900 })
  const quiet = lead('quiet', { since: 800 })
  const busy = lead('busy', { since: 300 })
  const fleet = fleetOf(idle, quiet, busy)
  assert.equal(pickLead(fleet, 'idle')?.id, 'idle')
  assert.equal(pickLead(fleet, 'vanished')?.id, 'quiet')
  assert.equal(pickLead(fleetOf(idle), undefined)?.id, 'idle')
  assert.equal(pickLead(fleetOf(), undefined), undefined)
})

test('shortName drops a plugin namespace and nothing else', () => {
  assert.equal(shortName('pstack:poteto-agent'), 'poteto-agent')
  assert.equal(shortName('Explore'), 'Explore')
  assert.equal(shortName('a: b'), 'a: b')
  assert.equal(toFleetView(lead('l', { members: [member('m', { name: 'pstack:poteto-agent' })] })).active[0]!.agent, 'poteto-agent')
})

test('a waiting agent names what it waits on', () => {
  const view = toFleetView(
    lead('l', { status: 'needs-you', activity: 'Bash ls', members: [member('a', { status: 'needs-you', activity: 'Edit' }), member('b', { status: 'needs-you' })] })
  )
  assert.equal(view.root.statusDetail, 'Needs you: Bash ls')
  assert.deepEqual(view.active.map((a) => a.statusDetail), ['Needs you: Edit', 'Needs you'])
})

test('a subagent card carries its task once, and a lead drops a task equal to its title', () => {
  const view = toFleetView(lead('l', { title: 'Fix it', task: 'Fix it', members: [member('a', { task: 'Review the diff', activity: 'Bash' })] }))
  const [a] = view.active
  assert.equal(a!.title, 'Review the diff')
  assert.equal(a!.task, undefined)
  assert.equal(a!.taskText, 'Review the diff')
  assert.equal(a!.activity, 'Bash')
  assert.equal(view.root.task, undefined)
  assert.equal(toFleetView(lead('l', { title: 'Chat name', task: 'Fix it' })).root.task, 'Fix it')
  assert.equal(toFleetView(lead('l', { title: `${'x'.repeat(79)}…`, task: 'x'.repeat(200) })).root.task, undefined)
})

test('runStart: the earliest of the lead, its live members and its open block', () => {
  const l = lead('l', { since: 5000, members: [member('a', { startedAt: 2000 }), member('gone', { status: 'done', startedAt: 100, endedAt: 900 })] })
  assert.equal(runStart(l), 2000)
  const block = { id: 'l:1', start: 1500, end: undefined, status: 'running' as const, label: undefined, text: undefined }
  assert.equal(runStart(l, { l: [block] }), 1500)
  assert.equal(runStart(l, { l: [{ ...block, end: 1800 }] }), 2000)
  assert.equal(runStart(lead('x', { since: null })), undefined)
  assert.equal(toFleetView(l).root.startedAt, 2000)
})

test('recordLanes: the lead block starts when its live subagents did', () => {
  const l = lead('l', { since: 5000, members: [member('a', { startedAt: 2000 })] })
  const history = recordLanes({}, fleetOf(l), 6000)
  assert.equal(history.l![0]!.start, 2000)
})

test('lane labels are one clipped line, the full text stays', () => {
  const long = `until grep -q "ok interact" ${'x'.repeat(100)}\nsecond`
  assert.equal(clipLabel(long)!.length, LABEL_MAX)
  assert.equal(clipLabel('short\nmore'), 'short')
  assert.equal(clipLabel(undefined), undefined)
  const history = recordLanes({}, fleetOf(lead('l', { task: long })), 2000)
  assert.equal(history.l![0]!.label!.length, LABEL_MAX)
  assert.equal(history.l![0]!.text, long)
})

test('toLanesView: lanes use the short badge', () => {
  const l = lead('l', { members: [member('m', { name: 'pstack:poteto-agent' })] })
  const view = toLanesView(recordLanes({}, fleetOf(l), 2000), l)
  assert.deepEqual(view.lanes.map((x) => x.agent), ['Claude', 'poteto-agent'])
})

test('pickLead: the workspace on screen decides, and only a pin shows another one', () => {
  const here = (...leads: Lead[]): Fleet => ({ leads, here: { id: 'ws', name: 'ws' } })
  const elsewhereWaiting = lead('w', { status: 'needs-you', since: 300 })
  const done = (id: string, extra: Partial<Lead> = {}) => lead(id, { status: 'done', ...extra })
  const h1 = lead('h1', { active: true, since: 10 })
  assert.equal(pickLead(here(elsewhereWaiting, h1), undefined)!.id, 'h1')
  assert.equal(pickLead(here(elsewhereWaiting, done('d', { active: true })), undefined)!.id, 'd')
  assert.equal(pickLead(here(elsewhereWaiting, lead('b', { since: 999 })), undefined), undefined)
  assert.equal(pickLead(here(elsewhereWaiting, h1), 'w')!.id, 'w')
  assert.equal(pickLead(here(elsewhereWaiting, h1), 'gone')!.id, 'h1')
  assert.equal(pickLead(here(h1, lead('h2', { active: true, status: 'needs-you', since: 5 })), undefined)!.id, 'h2')
  assert.equal(pickLead(here(h1, lead('h3', { active: true, since: 50 })), undefined)!.id, 'h3')
  const subWaits = lead('h4', { active: true, since: 1, members: [member('s', { status: 'needs-you' })] })
  assert.equal(pickLead(here(lead('h3', { active: true, since: 50 }), subWaits), undefined)!.id, 'h4')
  assert.equal(pickLead(here(done('d1', { active: true, since: 999 }), h1), undefined)!.id, 'h1')
})
