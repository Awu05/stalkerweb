import { describe, it, expect } from 'vitest'
import fs from 'fs'
import path from 'path'
import { fileURLToPath } from 'url'

// The server also runs inside the Solo Android app, on nodejs-mobile's Node,
// which is built without ICU (v8_enable_i18n_support: 0). There a regex with
// \p{…} is a SyntaxError when its file loads, so the server never starts.
// (Its dependencies are checked when android/scripts/pack-solo-server.sh packs them.)
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const SKIP = new Set(['node_modules', 'tests', 'data', 'coverage'])

function sources(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    if (SKIP.has(e.name) || e.name.startsWith('.')) return []
    const p = path.join(dir, e.name)
    if (e.isDirectory()) return sources(p)
    return /\.(c|m)?js$/.test(e.name) ? [p] : []
  })
}

describe('the server runs on a Node without ICU (Solo)', () => {
  it('has no Unicode property escapes', () => {
    const ESCAPE = String.fromCharCode(92) + 'p{'   // a backslash, then p{
    const found = sources(root).filter((f) => fs.readFileSync(f, 'utf8').includes(ESCAPE)).map((f) => path.relative(root, f))
    expect(found).toEqual([])
  })
})
