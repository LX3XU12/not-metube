// Not MeTube Feed Grabber — Content Script
// Runs on every youtube.com page, watches the feed for video IDs.

const seen = new Set()
let enabled = false

chrome.storage.local.get('enabled', ({ enabled: e }) => { enabled = !!e })
chrome.runtime.onMessage.addListener(msg => {
  if (msg.type === 'SET_ENABLED') enabled = msg.enabled
})

// ── Extract video IDs from the current DOM ─────────────────────────────
function extractVideos() {
  if (!enabled) return []
  const results = []

  // Covers home, subscriptions, search, watch-page sidebar
  const links = document.querySelectorAll(
    'a[href*="watch?v="], a[href*="shorts/"]'
  )

  links.forEach(link => {
    let id = null
    const m1 = link.href.match(/[?&]v=([a-zA-Z0-9_-]{11})/)
    const m2 = link.href.match(/\/shorts\/([a-zA-Z0-9_-]{11})/)
    if (m1) id = m1[1]
    else if (m2) id = m2[1]
    if (!id || seen.has(id)) return

    // Title — try several known selectors
    const container = link.closest(
      'ytd-rich-item-renderer, ytd-compact-video-renderer, ytd-video-renderer, ytd-reel-item-renderer, ytd-grid-video-renderer'
    )
    const titleEl = container?.querySelector('#video-title, .title, yt-formatted-string#video-title')
    const title   = titleEl?.textContent?.trim() || ''

    results.push({ id, title, url: `https://www.youtube.com/watch?v=${id}` })
    seen.add(id)
  })

  return results
}

// ── Send batch to service worker ────────────────────────────────────────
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
