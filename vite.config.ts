import { fileURLToPath } from 'node:url'
import solid from 'vite-plugin-solid'
import { defineConfig } from 'vite'

// Orca has no build step and no network in panels: the panel ships prebuilt in dist/ with relative URLs.
export default defineConfig({
  root: fileURLToPath(new URL('./app', import.meta.url)),
  base: './',
  plugins: [solid()],
  build: { outDir: '../dist', emptyOutDir: true, sourcemap: false, target: 'es2022' }
})
