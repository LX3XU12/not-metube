// Not MeTube Feed Grabber — Service Worker (MV3)

const SERVER = 'http://localhost:3001'

let enabled = false
const stats = { queued: 0, skipped: 0, errors: 0 }

// ── Boot ──────────────────────────────────────────────────────────────
chrome.storage.local.get(['enabled', 'stats'], ({ enabled: e, stats: s }) => {
  enabled = !!e
  if (s) Object.assign(stats, s)
  refreshBadge()
})

// ── Message handler ───────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  switch (msg.type) {

    case 'FEED_VIDEOS':
      if (enabled) importBatch(msg.videos)
      break

    case 'TOGGLE': {
      enabled = !enabled
      chrome.storage.local.set({ enabled })
      refreshBadge()
      // Notify open YouTube tabs
      chrome.tabs.query({ url: 'https://www.youtube.com/*' }, tabs =>
        tabs.forEach(t => chrome.tabs.sendMessage(t.id, { type: 'SET_ENABLED', enabled }).catch(() => {}))
      )
      reply({ enabled })
      break
    }

    case 'GET_STATUS':
      reply({ enabled, stats })
      break

    case 'CLEAR_STATS':
      Object.assign(stats, { queued: 0, skipped: 0, errors: 0 })
      chrome.storage.local.set({ stats })
      reply({ ok: true })
      break
  }
  return true // keep channel open for async
})

// ── Batch import ──────────────────────────────────────────────────────
async function importBatch(videos) {
  try {
    const res = await fetch(`${SERVER}/api/import-batch`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ videos }),
    })
    if (!res.ok) throw new Error(`Server ${res.status}`)

    const data = await res.json()
    stats.queued  += data.queued
    stats.skipped += data.skipped
    chrome.storage.local.set({ stats })
    refreshBadge()

    if (data.queued > 0) {
      chrome.notifications.create(`nm_${Date.now()}`, {
        type:    'basic',
        iconUrl: 'icon.png',
        title:   'Not MeTube',
        message: `Queued ${data.queued} new video${data.queued !== 1 ? 's' : ''} for download`,
        silent:  true,
      })
    }
  } catch (err) {
    stats.errors++
    chrome.storage.local.set({ stats })
    console.warn('[Not MeTube]', err.message)
  }
}

function refreshBadge() {
  chrome.action.setBadgeText({ text: enabled ? 'ON' : '' })
  chrome.action.setBadgeBackgroundColor({ color: enabled ? '#ff0000' : '#666' })
}
