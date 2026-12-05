import { describe, it, expect, beforeAll, beforeEach, afterAll } from 'vitest'
import express from 'express'
import packagesModule from '../routes/packages.js'

const row = (id, name, optional, subscribed) => ({ package_id: String(id), name, type: 'tv', optional, subscribed, secret: 'x' })
const subscribeAction = 'subscribe_to_package'
const deferred = () => {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

describe('packages API', () => {
  let server, base, appState, calls, state, refusal, readList, readPrice, changed, channelReloads

  function session(mac) {
    const client = {
      timeout: 1000,
      getBasePath: () => 'https://example.invalid/',
      async _stalkerCall(params) {
        calls.push({ ...params, mac })
        switch (params.action) {
          case 'get_user_packages':
            return { js: await readList(params) }
          case 'check_price':
            return { js: readPrice() }
          default: {
            if (refusal) return { js: refusal }
            const subscribe = params.action === subscribeAction
            state.find((r) => r.package_id === params.package_id).subscribed = subscribe
            changed = true
            return { js: { result: subscribe ? 1 : true } }
          }
        }
      },
    }
    return { isAuthenticated: () => true, client, identity: { mac } }
  }

  beforeAll(async () => {
    appState = { channelManager: { refreshChannels: async () => { channelReloads++ } } }
    const app = express()
    app.use(express.json())
    app.use('/api/packages', packagesModule(appState))
    await new Promise((r) => { server = app.listen(0, r) })
    base = `http://127.0.0.1:${server.address().port}/api/packages`
  })

  beforeEach(() => {
    calls = []
    changed = false
    channelReloads = 0
    refusal = null
    state = [row(1, 'FIXED', false, true), row(2, 'ENGLISH | UK', true, false), row(3, 'ENGLISH | USA', true, true)]
    readList = () => ({ total_items: state.length, data: state })
    readPrice = () => ({ result: '5.00' })
    appState.sessionManager = session('ACCOUNT-A')
  })

  afterAll(() => server.close())
  const post = (id, body) => fetch(`${base}/${id}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const list = async () => (await fetch(base)).json()
  async function price(id, scope) {
    scope ??= (await list()).scope
    return fetch(`${base}/${id}/price?scope=${encodeURIComponent(scope)}`)
  }
  async function quote(id = 2) {
    const answer = await (await price(id)).json()
    return { subscribe: answer.subscribe, confirm: true, quote: answer.quote }
  }
  const changes = () => calls.filter((c) => [subscribeAction, 'unsubscribe_from_package'].includes(c.action))

  it('reads all pages keyed by the package IDs and lists only the plain fields', async () => {
    readList = ({ p }) => ({
      total_items: 3,
      data: [
        [state[0]],
        [{ ...state[1], package_id: undefined, services_package_id: 2 }],
        [state[2]],
      ][(p ?? 1) - 1],
    })
    expect((await list()).packages).toEqual([
      { id: '1', name: 'FIXED', type: 'tv', optional: false, subscribed: true },
      { id: '2', name: 'ENGLISH | UK', type: 'tv', optional: true, subscribed: false },
      { id: '3', name: 'ENGLISH | USA', type: 'tv', optional: true, subscribed: true },
    ])
  })

  it('reports the price and requires a matching confirmation for an optional package', async () => {
    const offer = await (await price(2)).json()
    expect(offer).toMatchObject({ price: '5.00', subscribe: true })
    expect((await post(2, { subscribe: true, quote: offer.quote })).status).toBe(400)
    expect((await post(2, { subscribe: false, confirm: true, quote: offer.quote })).status).toBe(409)
    expect((await post(3, { subscribe: true, confirm: true, quote: offer.quote })).status).toBe(409)
    expect((await price(1)).status).toBe(403)
    expect((await price(99)).status).toBe(404)
    expect(changes()).toEqual([])
  })

  it('subscribes and leaves an optional package with separate quotes', async () => {
    const on = await (await post(2, await quote())).json()
    expect(on.packages.find((p) => p.id === '2').subscribed).toBe(true)
    const off = await (await post(2, await quote())).json()
    expect(off.packages.find((p) => p.id === '2').subscribed).toBe(false)
  })

  it('issues no confirmation for a failed or missing price and accepts a zero price', async () => {
    for (const read of [() => { throw new Error('Price check unavailable') }, () => ({ result: '' })]) {
      readPrice = read
      const response = await price(2)
      expect(response.status).toBe(502)
      expect((await response.json()).quote).toBeUndefined()
    }
    readPrice = () => ({ result: 0 })
    expect(await (await price(2)).json()).toMatchObject({ price: 0, quote: expect.any(String) })
    expect(changes()).toEqual([])
  })

  it('reports the portal refusal and consumes the quote', async () => {
    refusal = { message: 'Not enough balance' }
    const offer = await quote()
    const res = await post(2, offer)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe('Not enough balance')
    expect((await post(2, offer)).status).toBe(409)
    expect(changes()).toHaveLength(1)
    refusal = { result: 0 }
    expect((await post(2, await quote())).status).toBe(409)
  })

  it('keeps confirmed changes when the list stays stale', async () => {
    readList = () => ({ data: state.map((p) => p.package_id === '2' ? { ...p, subscribed: false } : p) })
    const on = await (await post(2, await quote())).json()
    expect(on.packages.find((p) => p.id === '2').subscribed).toBe(true)
    expect((await price(2)).status).toBe(409)
    expect(changes()).toHaveLength(1)
    readList = () => ({ data: state })
    await list()
  })

  it('returns success and reloads channels independently of the package list', async () => {
    const offer = await quote()
    readList = () => {
      if (changed) throw new Error('Package list is unavailable')
      return { data: state }
    }
    const res = await post(2, offer)
    expect(res.status).toBe(200)
    const answer = await res.json()
    expect(answer.changed).toBe(true)
    expect(answer.packages.find((p) => p.id === '2').subscribed).toBe(true)
    expect(channelReloads).toBe(1)
    expect((await fetch(base)).status).toBe(502)
    expect((await post(2, offer)).status).toBe(409)
    expect(changes()).toHaveLength(1)
    readList = () => ({ data: state })
    await list()
  })

  it('rejects a list scope and quote from a previous portal session', async () => {
    const { scope } = await list()
    const offer = await quote()
    appState.sessionManager = session('ACCOUNT-B')
    expect((await price(2, scope)).status).toBe(409)
    expect((await post(2, offer)).status).toBe(409)
    expect(changes()).toEqual([])
  })

  it.each([false, true])('rejects a concurrent duplicate with a portal switch set to %s', async (switchPortal) => {
    const offer = await quote()
    const entered = deferred()
    const finish = deferred()
    readList = async () => {
      entered.resolve()
      await finish.promise
      return { data: state }
    }

    const first = post(2, offer)
    await entered.promise
    try {
      expect((await post(2, offer)).status).toBe(409)
      if (switchPortal) appState.sessionManager = session('ACCOUNT-B')
    } finally {
      finish.resolve()
    }
    expect((await first).status).toBe(switchPortal ? 409 : 200)
    expect(changes().map((call) => call.mac)).toEqual(switchPortal ? [] : ['ACCOUNT-A'])
    await list()
  })
})
