import { build } from 'esbuild'
import { chmodSync, readFileSync } from 'node:fs'

const page = await build({ entryPoints: ['src/ui/page.ts'], bundle: true, minify: true, format: 'esm', target: 'es2022', write: false })
await build({
  entryPoints: ['src/cli.ts'],
  outfile: 'dist/stickout.mjs',
  bundle: true,
  platform: 'node',
  target: 'node20',
  format: 'esm',
  banner: { js: '#!/usr/bin/env node' },
  loader: { '.html': 'text', '.css': 'text', '.woff2': 'base64' },
  define: { MENU_SWIFT: JSON.stringify(readFileSync('src/menu/main.swift', 'utf8')), PAGE_JS: JSON.stringify(page.outputFiles[0].text), VERSION: JSON.stringify(JSON.parse(readFileSync('package.json', 'utf8')).version) },
  logLevel: 'warning',
})
chmodSync('dist/stickout.mjs', 0o755)
