// Not MeTube Feed Grabber — Content Script
// Watches the YouTube feed (home / subscriptions) for UNWATCHED videos and
// forwards them to the service worker, which auto-downloads them.

const seen = new Set()
let enabled = false

chrome.storage.local.get('enabled', ({ enabled: e }) => { enabled = !!e })
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === 'SET_ENABLED') {
    enabled = msg.enabled
    if (enabled) send(extractVideos()) // immediate scan when turned on
  }
})

// Only treat real feed surfaces as "the feed" — not the watch-page sidebar,
// search results, or channel pages.
function onFeedPage() {
  const p = location.pathname
  return p === '/' || p.startsWith('/feed')
}

// A feed item counts as "watched" if YouTube shows a resume-progress bar.
function isWatched(container) {
  if (!container) return false
  const bar = container.querySelector(
    'ytd-thumbnail-overlay-resume-playback-renderer, #progress, .ytd-thumbnail-overlay-resume-playback-renderer'
  )
  if (bar) return true
  // "Watched" badge label fallback
  const status = container.querySelector('#metadata-line, .badge-shape-wiz__text')
  return /\bwatched\b/i.test(status?.textContent || '')
}

function extractVideos() {
  if (!enabled || !onFeedPage()) return []
  const results = []

  // Limit to feed item containers so we don't grab recommendations everywhere.
  const items = document.querySelectorAll(
    'ytd-rich-item-renderer, ytd-grid-video-renderer, ytd-reel-item-renderer, ytm-shorts-lockup-view-model'
  )

  items.forEach(container => {
    if (isWatched(container)) return
    const link = container.querySelector('a[href*="watch?v="], a[href*="/shorts/"]')
    if (!link) return

    const m1 = link.href.match(/[?&]v=([a-zA-Z0-9_-]{11})/)
    const m2 = link.href.match(/\/shorts\/([a-zA-Z0-9_-]{11})/)
    const id = m1 ? m1[1] : (m2 ? m2[1] : null)
    if (!id || seen.has(id)) return

    const titleEl = container.querySelector('#video-title, yt-formatted-string#video-title, .title')
    const title   = titleEl?.textContent?.trim() || ''

    results.push({ id, title, url: `https://www.youtube.com/watch?v=${id}` })
    seen.add(id)
  })

  return results
}

function send(videos) {
  if (!videos.length) return
  chrome.runtime.sendMessage({ type: 'FEED_VIDEOS', videos }).catch(() => {})
}

// Initial scan
send(extractVideos())

// Watch for lazy-loaded content (infinite scroll, SPA navigation)
let debounce = null
new MutationObserver(() => {
  clearTimeout(debounce)
  debounce = setTimeout(() => send(extractVideos()), 800)
}).observe(document.body, { childList: true, subtree: true })
