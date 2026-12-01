import { fileURLToPath } from 'node:url'
import solid from 'vite-plugin-solid'
import { defineConfig } from 'vite'

// Orca has no build step and no network in panels: the panel ships prebuilt in dist/ with relative URLs.
export default defineConfig({
  root: fileURLToPath(new URL('./app', import.meta.url)),
  base: './',
  plugins: [solid()],
  // src/ answers to the root tsconfig, which extends Orca's generated .orca/types: a fresh clone has none, and the build must not need it.
  // A string, not an object: Vite still loads the file to merge into an object.
  esbuild: { tsconfigRaw: '{"compilerOptions":{"target":"es2022"}}' },
  build: { outDir: '../dist', emptyOutDir: true, sourcemap: false, target: 'es2022' }
})
