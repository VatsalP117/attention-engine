import { execFileSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { DESK, HOME, makeDesk } from './desk.ts'
import { bold, dim } from './print.ts'

const ID = 'dev.stickout.menu'
const APP = () => join(HOME(), 'Stickout.app')
const AGENT = () => join(homedir(), 'Library/LaunchAgents', `${ID}.plist`)

const xml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
export const plist = (o: Record<string, string | boolean | string[]>) =>
  `<?xml version="1.0" encoding="UTF-8"?>\n<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">\n<plist version="1.0"><dict>\n${
    Object.entries(o).map(([k, v]) => `<key>${k}</key>${typeof v === 'boolean' ? `<${v}/>` : Array.isArray(v) ? `<array>${v.map(x => `<string>${xml(x)}</string>`).join('')}</array>` : `<string>${xml(v)}</string>`}`).join('\n')
  }\n</dict></plist>\n`

const quiet = (cmd: string, args: string[]) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true } catch { return false } }
const domain = () => `gui/${process.getuid!()}`
const stop = () => quiet('launchctl', ['bootout', `${domain()}/${ID}`])

/** Built here from source, so there is nothing to download, trust or sign. */
function build() {
  const work = mkdtempSync(join(tmpdir(), 'stickout-menu-')), app = join(work, 'Stickout.app'), inside = join(app, 'Contents/MacOS')
  try {
    mkdirSync(inside, { recursive: true })
    writeFileSync(join(work, 'main.swift'), MENU_SWIFT)
    writeFileSync(join(app, 'Contents/Info.plist'), plist({
      CFBundleIdentifier: ID, CFBundleName: 'Stickout', CFBundleExecutable: 'Stickout', CFBundlePackageType: 'APPL', CFBundleShortVersionString: VERSION, CFBundleVersion: VERSION,
      LSUIElement: true, NSHighResolutionCapable: true, StickoutHome: HOME(), StickoutNode: process.execPath,
    }))
    try { execFileSync('xcrun', ['swiftc', '-O', '-swift-version', '5', '-o', join(inside, 'Stickout'), join(work, 'main.swift')], { stdio: ['ignore', 'ignore', 'pipe'] }) } catch (e: any) {
      throw new Error(`The menu bar app could not be built: ${/error: .*/.exec(String(e.stderr))?.[0] ?? 'swiftc failed'}`)
    }
    execFileSync('codesign', ['-s', '-', '--force', app], { stdio: 'ignore' })
    rmSync(APP(), { recursive: true, force: true })
    try { renameSync(app, APP()) } catch { execFileSync('cp', ['-R', app, APP()]) }
  } finally { rmSync(work, { recursive: true, force: true }) }
}

export function menuOn(): string {
  if (process.platform !== 'darwin') throw new Error('The menu bar app is only for macOS.')
  if (!quiet('xcode-select', ['-p'])) throw new Error('Building the menu bar app needs Apple’s command line tools. Run xcode-select --install, then try again.')
  makeDesk()
  // The hooks and the app both run this copy, so it has to know about the menu bar.
  const self = fileURLToPath(import.meta.url), copy = join(HOME(), 'stickout.mjs')
  if (self !== copy) copyFileSync(self, copy)
  build()
  stop()
  mkdirSync(join(homedir(), 'Library/LaunchAgents'), { recursive: true })
  writeFileSync(AGENT(), plist({ Label: ID, ProgramArguments: [join(APP(), 'Contents/MacOS/Stickout')], RunAtLoad: true, AbandonProcessGroup: true, LimitLoadToSessionType: 'Aqua', ProcessType: 'Interactive' }))
  // The old one may need a moment to leave.
  for (let i = 0; ; i++) {
    if (quiet('launchctl', ['bootstrap', domain(), AGENT()])) break
    if (i > 10) throw new Error(`The app was built but could not be started. Open ${APP()} to start it.`)
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300)
  }
  return [
    `${bold('Stickout is in your menu bar')}, and will be there when you log in.`, '',
    'It stays grey while nothing needs you. A red ball means an agent is asking you something, or something sticks out.',
    `It shows projects where you have run ${bold('stickout on')}.`, '', dim('stickout menu off  removes it again'),
  ].join('\n')
}

export function menuOff(): string {
  if (process.platform !== 'darwin') throw new Error('The menu bar app is only for macOS.')
  const was = existsSync(APP()) || existsSync(AGENT())
  stop()
  rmSync(AGENT(), { force: true }); rmSync(APP(), { recursive: true, force: true }); rmSync(DESK(), { recursive: true, force: true })
  return was ? 'Stickout is gone from your menu bar.' : 'Stickout was not in your menu bar.'
}
