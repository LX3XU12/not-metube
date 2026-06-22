// All paths are relative — Vite proxies /api and /videos to localhost:3001

export async function checkStatus() {
  try {
    const res = await fetch('/api/status', { signal: AbortSignal.timeout(4000) })
    if (!res.ok) return { ok: false, ytdlp: false }
    return res.json()
  } catch {
    return { ok: false, ytdlp: false }
  }
}

export async function fetchLibrary() {
  const res = await fetch('/api/library')
  if (!res.ok) throw new Error('Failed to load library')
  return res.json()
}

export async function requestDownload(url) {
  const res = await fetch('/api/download', {
    method:  'POST',
    headers: { 'Content-Type': 'application/json' },
    body:    JSON.stringify({ url }),
  })
  if (!res.ok) throw new Error('Download request failed')
  return res.json()
}

/** Returns an unsubscribe function */
export function watchProgress(downloadId, onEvent) {
  const sse = new EventSource(`/api/progress/${downloadId}`)
  sse.onmessage = e => { try { onEvent(JSON.parse(e.data)) } catch {} }
  sse.onerror   = () => sse.close()
  return () => sse.close()
}

export async function removeVideo(id) {
  const res = await fetch(`/api/library/${id}`, { method: 'DELETE' })
  if (!res.ok) throw new Error('Delete failed')
  return res.json()
}
