// One delegated tooltip for the whole panel. Native `title` tooltips do not reliably show in a plugin frame, and the vendored
// cards hide their text under a full-card button, so the text under the pointer is found with `elementsFromPoint`.
const SHOW_MS = 300

/** What hovering a card (outside its own tooltips) says, from the markers the vendored card sets. */
export function cardHint(card: Element): string {
  if (card instanceof HTMLElement && card.dataset.openable === 'false') return "Orca can't switch to a folder workspace"
  return card instanceof HTMLElement && card.dataset.kind === 'root' ? "Open this agent's workspace" : "Open its lead's workspace"
}

const isClipped = (e: Element): boolean => e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === 'ellipsis'

/** The tooltip text for one element: an explicit tip (a `title` is adopted into `data-tip`), a full name, or clipped text. */
function candidate(e: Element, fullName: (e: Element) => string | undefined): string | undefined {
  const holder = e.closest('[data-tip],[title]')
  if (holder instanceof HTMLElement && holder.title) {
    holder.dataset.tip = holder.title
    holder.removeAttribute('title') // else the native tooltip shows as well
  }
  const explicit = holder instanceof HTMLElement ? holder.dataset.tip : undefined
  const clipped = isClipped(e) ? e.textContent?.trim() : undefined
  const name = fullName(e)
  const own = name ?? clipped
  if (own && explicit && explicit !== own) return `${own} — ${explicit}`
  return own ?? explicit
}

export function textAt(stack: readonly Element[], fullName: (e: Element) => string | undefined): string | undefined {
  for (const e of stack) {
    const text = candidate(e, fullName)
    if (text) return text
  }
  const card = stack.map((e) => e.closest('[data-bn-card]')).find((c) => c !== null)
  return card ? cardHint(card) : undefined
}

export function installTips(root: HTMLElement, fullName: (e: Element) => string | undefined): () => void {
  const tip = document.createElement('div')
  tip.className = 'fs-tip'
  tip.setAttribute('role', 'tooltip')
  tip.hidden = true
  document.body.append(tip)
  let timer: ReturnType<typeof setTimeout> | undefined
  let frame = 0
  let wanted: string | undefined

  const hide = () => {
    clearTimeout(timer)
    cancelAnimationFrame(frame)
    wanted = undefined
    tip.hidden = true
  }
  const show = (text: string, x: number, y: number) => {
    tip.textContent = text
    tip.hidden = false
    const { width, height } = tip.getBoundingClientRect()
    const left = Math.max(6, Math.min(x + 10, innerWidth - width - 6))
    const top = y + 22 + height > innerHeight - 6 ? Math.max(6, y - height - 10) : y + 22
    tip.style.transform = `translate(${left}px, ${top}px)`
  }
  const point = (text: string | undefined, x: number, y: number) => {
    if (text === wanted) return
    clearTimeout(timer)
    wanted = text
    tip.hidden = true
    if (text) timer = setTimeout(() => show(text, x, y), SHOW_MS)
  }

  const onMove = (ev: PointerEvent) => {
    if (ev.pointerType === 'touch') return
    cancelAnimationFrame(frame)
    frame = requestAnimationFrame(() => point(textAt(document.elementsFromPoint(ev.clientX, ev.clientY), fullName), ev.clientX, ev.clientY))
  }
  const onFocus = (ev: FocusEvent) => {
    const target = ev.target
    if (!(target instanceof Element) || !target.matches(':focus-visible')) return
    const stack = [target, ...(target.parentElement ? [target.parentElement] : [])]
    const text = textAt(stack, fullName)
    if (!text) return
    const r = target.getBoundingClientRect()
    clearTimeout(timer)
    wanted = text
    show(text, r.left, r.top - 8)
  }
  const onKey = (ev: KeyboardEvent) => ev.key === 'Escape' && hide()

  root.addEventListener('pointermove', onMove)
  root.addEventListener('pointerleave', hide)
  root.addEventListener('pointerdown', hide)
  root.addEventListener('focusin', onFocus)
  root.addEventListener('focusout', hide)
  root.addEventListener('scroll', hide, true)
  document.addEventListener('keydown', onKey)
  return () => {
    hide()
    root.removeEventListener('pointermove', onMove)
    root.removeEventListener('pointerleave', hide)
    root.removeEventListener('pointerdown', hide)
    root.removeEventListener('focusin', onFocus)
    root.removeEventListener('focusout', hide)
    root.removeEventListener('scroll', hide, true)
    document.removeEventListener('keydown', onKey)
    tip.remove()
  }
}
