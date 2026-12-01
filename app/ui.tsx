import type { Ui, UiTooltipProps } from '@opencode/plugin/gui'
import { ui as bastion } from '../vendor/bastion/preview/ui'

// Bastion's preview shim passes tooltips through. This one marks its content with `data-tip`, which the shell's
// delegated tooltip (app/tips.ts) shows; `display: contents` keeps the wrapper out of the layout.
const Tooltip = (props: UiTooltipProps) => (
  <span style="display: contents" data-tip={typeof props.value === 'string' ? props.value : undefined}>
    {props.children}
  </span>
)

export const ui: Pick<Ui, 'Icon' | 'Tooltip' | 'Loader'> = { ...bastion, Tooltip }
