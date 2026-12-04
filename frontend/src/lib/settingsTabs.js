// The Settings tabs (pages/SetupPage.jsx) and which one opens.
export const SETTINGS_TABS = [
  { id: 'viewers',    label: 'Viewers' },
  { id: 'connection', label: 'Connection' },
  { id: 'packages',   label: 'Packages' },
  { id: 'links',      label: 'Links' },
  { id: 'playback',   label: 'Playback' },
  { id: 'logos',      label: 'Logos' },
  { id: 'activity',   label: 'Activity' },
]

const isTab = (id) => SETTINGS_TABS.some((t) => t.id === id)

// The tab named in the address (?tab=), else Connection while no portal is
// connected (the only thing to do on first run), else the first tab. Opening
// Settings always starts at the first tab; the last one used is not remembered.
export function chooseTab(requested, connected) {
  if (isTab(requested)) return requested
  return connected ? SETTINGS_TABS[0].id : 'connection'
}
