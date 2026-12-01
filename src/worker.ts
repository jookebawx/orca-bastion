import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import type { OrcaWorkerApi } from 'orca/worker'
import { cliNames } from './cli'
import { goToTarget, needsYouCount, needsYouText, parseFleet } from './fleet'
import type { Fleet } from './protocol'
import './protocol'

// `orca` is not on PATH in the worker; the CLI ships next to the Electron resources.
const cliPath = () => {
  const bin = join((process as unknown as { resourcesPath: string }).resourcesPath, 'bin')
  const paths = cliNames(process.platform).map((name) => join(bin, name))
  return paths.find((p) => existsSync(p)) ?? paths[0]
}

const run = (args: string[]) => {
  const cli = cliPath()
  return new Promise<string>((resolve, reject) =>
    execFile(cli, [...args, '--json'], { maxBuffer: 32 * 1024 * 1024, windowsHide: true, timeout: 20_000 }, (error, stdout, stderr) =>
      error
        ? reject(new Error(`Could not run \`orca ${args.slice(0, 2).join(' ')}\` (${cli}): ${stderr.trim() || error.message}. Is Orca running?`))
        : resolve(stdout)
    )
  )
}

let inflight: Promise<Fleet> | undefined
/** One read at a time: concurrent callers (panel, status bar, command) share it. */
const readFleet = (): Promise<Fleet> =>
  (inflight ??= run(['worktree', 'ps'])
    .then((out) => {
      try {
        return parseFleet(JSON.parse(out))
      } catch (error) {
        throw new Error(`Could not read \`orca worktree ps --json\` output: ${(error as Error).message}`)
      }
    })
    .finally(() => {
      inflight = undefined
    }))

const STATUS_ITEM = 'needs-you'
const REFRESH_MS = 30_000
const DEBOUNCE_MS = 500

// Everything below needs what the manifest may not declare yet (the status bar item, the command, the event, `agent:read`).
// Registering an undeclared command makes Orca refuse the whole plugin, so `agent:read` (granted together with them) gates it all.
function watchNeedsYou(orca: OrcaWorkerApi): void {
  if (!orca.grantedCapabilities.includes('agent:read')) return
  let stopped = false
  let poll: ReturnType<typeof setInterval> | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  let refreshing = false
  let again = false

  const refresh = async (): Promise<void> => {
    if (stopped) return
    if (refreshing) {
      again = true
      return
    }
    refreshing = true
    try {
      const count = needsYouCount(await readFleet())
      await orca.host.call('statusBar.update', { id: STATUS_ITEM, text: needsYouText(count), tone: 'warning', visible: count > 0 })
    } catch (error) {
      // A rejected update means the item is not declared (or not approved): stop asking. A failed read is retried next tick.
      if (!(error instanceof Error && error.message.startsWith('Could not'))) {
        stopped = true
        clearInterval(poll)
      }
    } finally {
      refreshing = false
      if (again && !stopped) {
        again = false
        void refresh()
      }
    }
  }

  poll = setInterval(() => void refresh(), REFRESH_MS)
  poll.unref?.()
  const schedule = () => {
    clearTimeout(timer)
    timer = setTimeout(() => void refresh(), DEBOUNCE_MS)
  }

  try {
    orca.events.on('agent.status.changed', schedule)
  } catch {
    // event not declared: the timer still refreshes
  }
  try {
    orca.commands.register('agent-fleet.go-to-waiting', async () => {
      const target = goToTarget(await readFleet())
      if (target === undefined || target.open === null) return 'No agent is waiting for you'
      await run(['worktree', 'activate', '--worktree', target.open])
      return `Opened ${target.workspace}`
    })
  } catch {
    // command not declared
  }
  void refresh()
}

export default function activate(orca: OrcaWorkerApi): void {
  orca.panels.handle('fleet.open', async ({ selector }) => {
    if (typeof selector !== 'string' || selector === '') throw new Error('No workspace to open')
    await run(['worktree', 'activate', '--worktree', selector])
    return { opened: true as const }
  })

  orca.panels.handle('fleet.get', readFleet)
  watchNeedsYou(orca)
}
