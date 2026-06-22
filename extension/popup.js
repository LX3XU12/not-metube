const SERVER = 'http://localhost:3001'

const togEl    = document.getElementById('tog')
const dotEl    = document.getElementById('dot')
const labelEl  = document.getElementById('server-label')
const nqEl     = document.getElementById('nq')
const nsEl     = document.getElementById('ns')
const neEl     = document.getElementById('ne')

async function init() {
  // Get state from background
  const status = await chrome.runtime.sendMessage({ type: 'GET_STATUS' }).catch(() => null)
  if (status) {
    togEl.checked   = status.enabled
    nqEl.textContent = status.stats.queued
    nsEl.textContent = status.stats.skipped
    neEl.textContent = status.stats.errors
  }

  // Ping server
  try {
    const res = await fetch(`${SERVER}/api/status`, { signal: AbortSignal.timeout(3000) })
    const data = await res.json()
    dotEl.className   = 'dot on'
    labelEl.textContent = data.ytdlp
      ? 'Server online · yt-dlp ready'
      : 'Server online · yt-dlp not found'
  } catch {
    dotEl.className   = 'dot off'
    labelEl.textContent = 'Server offline — start backend first'
  }
}

togEl.addEventListener('change', async () => {
  const r = await chrome.runtime.sendMessage({ type: 'TOGGLE' }).catch(() => null)
  if (r) togEl.checked = r.enabled
})

document.getElementById('open-app').addEventListener('click', () => {
  chrome.tabs.create({ url: 'http://localhost:5173' })
})

document.getElementById('clear').addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CLEAR_STATS' }).catch(() => {})
  nqEl.textContent = nsEl.textContent = neEl.textContent = '0'
})

init()
