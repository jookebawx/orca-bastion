import { For, Show, createSignal } from 'solid-js'
import { needsYouText, waitingCount } from '../src/fleet'
import type { Lead } from '../src/protocol'

export interface LeadListProps {
  live: readonly Lead[]
  finished: readonly Lead[]
  selectedId: string | undefined
  pinned: boolean
  commandCount: number
  showCommands: boolean
  onSelect: (id: string) => void
  onFollow: () => void
  onToggleCommands: () => void
}

function Row(props: { lead: Lead; selected: boolean; onSelect: () => void }) {
  const waiting = () => waitingCount(props.lead)
  return (
    <button
      type="button"
      class="fs-lead"
      data-status={props.lead.status}
      aria-pressed={props.selected}
      aria-current={props.selected ? 'true' : undefined}
      aria-label={`${props.lead.title}, ${props.lead.workspace}${waiting() > 0 ? `, ${needsYouText(waiting())}` : ''}`}
      onClick={props.onSelect}
    >
      <span class="fs-lead__dot" aria-hidden="true" />
      <span class="fs-lead__title">{props.lead.title}</span>
      <span class="fs-lead__ws">{props.lead.workspace}</span>
      <Show when={waiting() > 0}>
        <span class="fs-lead__need" data-tip={needsYouText(waiting())} aria-hidden="true">
          {waiting()}
        </span>
      </Show>
    </button>
  )
}

/** Which lead the panel shows: a short list of live leads, finished ones folded away. */
export function LeadList(props: LeadListProps) {
  const [showFinished, setShowFinished] = createSignal(false)
  // With nothing selected (the workspace on screen has no agent) the list is the only way to pick one.
  const many = () => props.live.length + props.finished.length > 1 || props.selectedId === undefined
  const row = (lead: Lead) => <Row lead={lead} selected={lead.id === props.selectedId} onSelect={() => props.onSelect(lead.id)} />
  return (
    <Show when={many() || props.commandCount > 0}>
      <section class="fs-leads" aria-label="Lead agents">
        <header class="fs-leads__head">
          <Show when={many()}>
            <span class="fs-leads__count">{props.live.length} live</span>
          </Show>
          <Show when={many() && props.pinned}>
            <button type="button" class="fs-chip" onClick={props.onFollow} data-tip="Go back to showing the workspace you are in">
              Follow
            </button>
          </Show>
          <Show when={props.commandCount > 0}>
            <button type="button" class="fs-chip fs-chip--end" aria-pressed={props.showCommands} onClick={props.onToggleCommands}>
              {props.showCommands ? 'Hide' : 'Show'} commands ({props.commandCount})
            </button>
          </Show>
        </header>
        <Show when={many()}>
          <ul class="fs-leads__list">
            <For each={props.live}>{(lead) => <li>{row(lead)}</li>}</For>
            <Show when={props.finished.length > 0}>
              <li>
                <button type="button" class="fs-fold" aria-expanded={showFinished()} onClick={() => setShowFinished((v) => !v)}>
                  Finished ({props.finished.length})
                </button>
              </li>
              <Show when={showFinished()}>
                <For each={props.finished}>{(lead) => <li>{row(lead)}</li>}</For>
              </Show>
            </Show>
          </ul>
        </Show>
      </section>
    </Show>
  )
}
