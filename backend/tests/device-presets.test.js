import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'
import express from 'express'
import devicePresetsModule from '../routes/devicePresets.js'

describe('device presets API', () => {
  let server, base, dir
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-device-presets-'))
    const app = express()
    app.use(express.json())
    app.use('/api/device-presets', devicePresetsModule(dir))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}/api/device-presets`
  })
  afterAll(() => { server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

  const call = async (method, suffix = '', body) => {
    const res = await fetch(base + suffix, { method, headers: { 'Content-Type': 'application/json' }, body: body && JSON.stringify(body) })
    return { status: res.status, body: await res.json() }
  }

  it('saves, replaces by name, keeps only the fingerprint fields, and deletes', async () => {
    expect((await call('GET')).body.presets).toEqual([])
    const saved = await call('POST', '', { name: ' My box ', fields: { stb_type: ' Pi+ ', hw_version: '1.0', evil: 'x' } })
    expect(saved.body.preset).toMatchObject({ name: 'My box', fields: { stb_type: 'Pi+', hw_version: '1.0', adid: '' } })
    expect(saved.body.preset.fields).not.toHaveProperty('evil')

    const again = await call('POST', '', { name: 'my BOX', fields: { stb_type: 'Other' } })
    expect(again.body.presets).toHaveLength(1)
    expect(again.body.preset).toMatchObject({ id: saved.body.preset.id, name: 'my BOX', fields: { stb_type: 'Other' } })
    expect(JSON.parse(fs.readFileSync(path.join(dir, 'device-presets.json'), 'utf8')).presets).toHaveLength(1)

    expect((await call('DELETE', `/${saved.body.preset.id}`)).body.presets).toEqual([])
    expect((await call('DELETE', '/nope')).status).toBe(404)
  })

  it('rejects a blank name', async () => {
    expect((await call('POST', '', { name: '  ', fields: {} })).status).toBe(400)
  })
})
