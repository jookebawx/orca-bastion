// What the vendored Bastion UI imports from OpenCode (type-only) or from Vite.
declare module '@opencode/plugin/gui' {
  import type { JSX } from 'solid-js'
  export type IconName = string
  export type ComposerPillTone = 'warning' | 'danger' | 'success' | 'neutral' | 'accent'
  export interface UiIconProps {
    name: IconName
    size?: 'small' | 'normal' | 'large'
    class?: string
  }
  export interface UiTooltipProps {
    value: JSX.Element
    placement?: 'top' | 'bottom' | 'left' | 'right'
    children?: JSX.Element
  }
  export interface UiLoaderProps {
    class?: string
  }
  export interface Ui {
    Icon: (props: UiIconProps) => JSX.Element
    Tooltip: (props: UiTooltipProps) => JSX.Element
    Loader: (props: UiLoaderProps) => JSX.Element
  }
}

declare module '*.svg?raw' {
  const markup: string
  export default markup
}
declare module '*.css'
