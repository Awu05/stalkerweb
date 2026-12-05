import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import express from 'express'
import settingsModule from '../routes/settings.js'
import ViewersManager from '../viewers/ViewersManager.js'
import { createViewerContext } from '../lib/viewerContext.js'

describe('schedule settings', () => {
  let server, base, dir, admin, guest
  const applied = { lists: null, details: null }
  beforeAll(async () => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sw-schedule-settings-'))
    const app = express()
    app.use(express.json())
    const viewers = new ViewersManager(dir)
    viewers.ensureInitialized({})
    admin = viewers.getDefault().id
    guest = viewers.create({ name: 'Guest' }).id
    app.use(createViewerContext(viewers).middleware)
    const appState = {
      viewers,
      vodRefresher: { setSchedule: (s) => { applied.lists = s } },
      vodMeta: { setSchedule: (s) => { applied.details = s } },
    }
    app.use('/api/settings', settingsModule({ dataDir: dir, downloadDir: dir }, appState))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}/api/settings`
  })
  afterAll(() => { server.closeAllConnections(); server.close(); fs.rmSync(dir, { recursive: true, force: true }) })

  const post = (body, viewer) => fetch(base, { method: 'POST', headers: { 'Content-Type': 'application/json', ...(viewer ? { 'X-Viewer': viewer } : {}) }, body: JSON.stringify(body) })
  const get = async () => (await fetch(base)).json()

  it('starts on the defaults, with the next run and the server time zone', async () => {
    const { schedule } = await get()
    expect(schedule.lists).toMatchObject({ enabled: true, time: null, next: null })
    expect(schedule.details).toMatchObject({ enabled: true, time: '00:00' })
    expect(schedule.details.next).toBeGreaterThan(Date.now())
    expect(typeof schedule.timezone).toBe('string')
  })

  it('only the admin can change it', async () => {
    expect((await post({ schedule: { details: { time: '04:00' } } })).status).toBe(403)
    expect((await post({ schedule: { details: { time: '04:00' } } }, guest)).status).toBe(403)
    expect((await get()).schedule.details.time).toBe('00:00')
  })

  it('saves a time and on/off, applies it to the running jobs, and refuses a bad time', async () => {
    expect((await post({ schedule: { lists: { time: '03:30' }, details: { enabled: false } } }, admin)).status).toBe(200)
    const { schedule } = await get()
    expect(schedule.lists).toMatchObject({ enabled: true, time: '03:30' })
    expect(schedule.lists.next).toBeGreaterThan(Date.now())
    expect(schedule.details).toMatchObject({ enabled: false, time: '00:00', next: null })
    expect(applied.lists).toEqual({ enabled: true, time: '03:30' })
    expect(applied.details).toEqual({ enabled: false, time: '00:00' })

    const bad = await post({ schedule: { lists: { time: '99:99' } } }, admin)
    expect(bad.status).toBe(400)
    expect((await get()).schedule.lists.time).toBe('03:30')
  })

  it('leaves a running schedule unchanged when settings cannot be saved', async () => {
    const before = (await get()).schedule.lists.time
    const running = applied.lists
    fs.mkdirSync(path.join(dir, 'config.json.tmp'))
    const response = await post({ schedule: { lists: { time: '08:40' } } }, admin)
    expect(response.status).toBe(500)
    expect(applied.lists).toBe(running)
    expect((await get()).schedule.lists.time).toBe(before)
  })
})
