import { describe, it, expect, beforeAll, afterAll } from 'vitest'
import express from 'express'
import packagesModule from '../routes/packages.js'

const row = (id, name, optional, subscribed) => ({ package_id: String(id), name, type: 'tv', optional, subscribed, secret: 'x' })

describe('packages API', () => {
  let server, base, calls, state, refuse = null, lag = 0
  beforeAll(async () => {
    calls = []
    state = [row(1, 'FIXED', false, true), row(2, 'ENGLISH | UK', true, false), row(3, 'ENGLISH | USA', true, true)]
    const client = {
      timeout: 1000,
      async _stalkerCall(params) {
        calls.push(params)
        if (params.action === 'get_user_packages') {
          const data = lag > 0 && lag-- ? state.map((r) => ({ ...r, subscribed: r.stale ?? r.subscribed })) : state
          return { js: { total_items: 3, max_page_items: 14, data } }
        }
        if (params.action === 'check_price') return { js: { result: '5.00' } }
        const pkg = state.find((r) => r.package_id === params.package_id)
        if (refuse) return refuse
        pkg.subscribed = params.action === 'subscribe_to_package'
        return { js: { result: params.action === 'subscribe_to_package' ? 1 : true } }
      },
    }
    const appState = { sessionManager: { isAuthenticated: () => true, client }, channelManager: { refreshChannels: async () => {} } }
    const app = express()
    app.use(express.json())
    app.use('/api/packages', packagesModule(appState, { settleMs: 1 }))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}/api/packages`
  })
  afterAll(() => server.close())
  const post = (id, body) => fetch(`${base}/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

  it('lists only the plain fields', async () => {
    const body = await (await fetch(base)).json()
    expect(body.packages).toEqual([
      { id: '1', name: 'FIXED', type: 'tv', optional: false, subscribed: true },
      { id: '2', name: 'ENGLISH | UK', type: 'tv', optional: true, subscribed: false },
      { id: '3', name: 'ENGLISH | USA', type: 'tv', optional: true, subscribed: true },
    ])
  })

  it('reports the price', async () => {
    expect((await (await fetch(`${base}/2/price`)).json()).price).toBe('5.00')
  })

  it('changes nothing without confirm, and never a plan package', async () => {
    calls.length = 0
    expect((await post(2, { subscribe: true })).status).toBe(400)
    expect((await post(1, { subscribe: false, confirm: true })).status).toBe(403)
    expect((await post(99, { subscribe: true, confirm: true })).status).toBe(404)
    expect(calls.some((c) => c.action === 'subscribe_to_package' || c.action === 'unsubscribe_from_package')).toBe(false)
  })

  it('subscribes and leaves an optional package', async () => {
    const on = await (await post(2, { subscribe: true, confirm: true })).json()
    expect(on.packages.find((p) => p.id === '2').subscribed).toBe(true)
    const off = await (await post(2, { subscribe: false, confirm: true })).json()
    expect(off.packages.find((p) => p.id === '2').subscribed).toBe(false)
  })

  it('reports the portal refusal instead of claiming success', async () => {
    refuse = { js: { message: 'Not enough balance' } }
    const res = await post(2, { subscribe: true, confirm: true })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Not enough balance')
    refuse = { js: { result: 0 } }
    expect((await post(2, { subscribe: true, confirm: true })).status).toBe(409)
    refuse = null
  })

  it('goes by the portal confirmation when its list lags behind', async () => {
    state.find((r) => r.package_id === '2').stale = false
    lag = 100   // every read stays out of date
    const on = await (await post(2, { subscribe: true, confirm: true })).json()
    lag = 0
    expect(on.packages.find((p) => p.id === '2').subscribed).toBe(true)
    expect(on.settled).toBe(false)
    state.find((r) => r.package_id === '2').subscribed = false
  })
})
