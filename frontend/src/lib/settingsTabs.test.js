import { describe, it, expect } from 'vitest'
import { chooseTab, SETTINGS_TABS } from './settingsTabs'

describe('chooseTab', () => {
  it('opens the tab named in the address', () => {
    expect(chooseTab('links', true)).toBe('links')
    expect(chooseTab('links', false)).toBe('links')
  })

  it('opens Connection before a portal is connected', () => {
    expect(chooseTab(null, false)).toBe('connection')
  })

  it('otherwise always opens the first tab', () => {
    expect(chooseTab(null, true)).toBe('viewers')
  })

  it('ignores tabs that do not exist', () => {
    expect(chooseTab('nope', true)).toBe('viewers')
  })

  it('has the seven tabs in order', () => {
    expect(SETTINGS_TABS.map((t) => t.id)).toEqual(['viewers', 'connection', 'packages', 'links', 'playback', 'logos', 'activity'])
  })
})
