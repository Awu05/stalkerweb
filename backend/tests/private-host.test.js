import { describe, expect, it } from 'vitest'
import { isPrivateOrLoopbackHost } from '../lib/privateHost.js'

const blocked = (url) => isPrivateOrLoopbackHost(new URL(url).hostname)

describe('isPrivateOrLoopbackHost', () => {
  it.each([
    'http://localhost/', 'http://localhost./', 'http://tv.localhost/', 'http://127.0.0.1/', 'http://0.0.0.0/', 'http://10.1.2.3/',
    'http://172.16.0.1/', 'http://172.31.0.1/', 'http://192.168.1.1/', 'http://169.254.169.254/',
    'http://[::]/', 'http://[::1]/', 'http://[::ffff:192.168.1.1]/', 'http://[fe80::1]/', 'http://[fd00::1]/',
    'file:///etc/passwd',
  ])('blocks %s', (url) => expect(blocked(url)).toBe(true))

  it.each([
    'http://cdn.example/', 'http://fcdn.example/', 'http://fd-cdn.example/', 'http://8.8.8.8/',
    'http://172.32.0.1/', 'http://192.169.0.1/', 'http://[2606:4700::1111]/',
  ])('allows %s', (url) => expect(blocked(url)).toBe(false))
})
