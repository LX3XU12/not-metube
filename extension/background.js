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

// Right-click → "Send to Not MeTube" on any YouTube video link or page.
chrome.runtime.onInstalled.addListener(() => {
  chrome.contextMenus.create({
    id: 'nm-send',
    title: 'Send to Not MeTube',
    contexts: ['link', 'page', 'video'],
    targetUrlPatterns: ['*://*.youtube.com/*', '*://youtu.be/*'],
    documentUrlPatterns: ['*://*.youtube.com/*'],
  })
})

chrome.contextMenus.onClicked.addListener((info, tab) => {
  const url = info.linkUrl || info.srcUrl || info.pageUrl || tab?.url
  if (url && isYouTubeVideoUrl(url)) sendSingle(url)
})

// ── Message handler ───────────────────────────────────────────────────
chrome.runtime.onMessage.addListener((msg, _sender, reply) => {
  switch (msg.type) {

    case 'FEED_VIDEOS':
      if (enabled) importBatch(msg.videos)
      break

    case 'DOWNLOAD_URL':
      sendSingle(msg.url).then(ok => reply({ ok })).catch(() => reply({ ok: false }))
      return true

    case 'TOGGLE': {
      enabled = !enabled
      chrome.storage.local.set({ enabled })
      refreshBadge()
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

function isYouTubeVideoUrl(url) {
  try {
    const u = new URL(url)
    const h = u.hostname.replace('www.', '')
    if (h === 'youtu.be') return u.pathname.length > 1
    if (h === 'youtube.com' || h === 'm.youtube.com')
      return u.searchParams.has('v') || u.pathname.startsWith('/shorts/')
    return false
  } catch { return false }
}

// ── Single-link download ──────────────────────────────────────────────
async function sendSingle(url) {
  try {
    const res = await fetch(`${SERVER}/api/download`, {
      method:  'POST',
      headers: { 'Content-Type': 'application/json' },
      body:    JSON.stringify({ url }),
    })
    if (!res.ok) {
      const body = await res.json().catch(() => ({}))
      throw new Error(body.error || `Server ${res.status}`)
    }
    stats.queued += 1
    chrome.storage.local.set({ stats })
    refreshBadge()
    notify(`Downloading 1 video`)
    return true
  } catch (err) {
    stats.errors++
    chrome.storage.local.set({ stats })
    notify(`Couldn't reach Not MeTube — is the app running?`)
    console.warn('[Not MeTube]', err.message)
    return false
  }
}

// ── Batch import (feed auto-download) ──────────────────────────────────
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

    if (data.storageFull) notify('Storage cap reached (5 GB) — downloads paused')
    else if (data.queued > 0) notify(`Queued ${data.queued} new video${data.queued !== 1 ? 's' : ''} for download`)
  } catch (err) {
    stats.errors++
    chrome.storage.local.set({ stats })
    console.warn('[Not MeTube]', err.message)
  }
}

function notify(message) {
  chrome.notifications.create(`nm_${Date.now()}`, {
    type: 'basic', iconUrl: 'icon128.png', title: 'Not MeTube', message, silent: true,
  }).catch(() => {})
}

function refreshBadge() {
  chrome.action.setBadgeText({ text: enabled ? 'ON' : '' })
  chrome.action.setBadgeBackgroundColor({ color: enabled ? '#ff0000' : '#666' })
}
