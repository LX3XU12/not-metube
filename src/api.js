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
  const data = await res.json().catch(() => ({}))
  if (!res.ok) throw Object.assign(new Error(data.error || 'Download request failed'), { status: res.status, storage: data.storage })
  return data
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

export async function fetchStorage() {
  const res = await fetch('/api/storage')
  if (!res.ok) throw new Error('Failed to load storage')
  return res.json()
}

async function postAction(id, action) {
  const res = await fetch(`/api/library/${id}/${action}`, { method: 'POST' })
  if (!res.ok) throw new Error(`${action} failed`)
  return res.json()
}

/** Mark a video watched. */
export const markWatched = (id) => postAction(id, 'watched')
/** Keep a video in the main feed (recommendable again). */
export const keepVideo   = (id) => postAction(id, 'keep')
/** Move a video into the Saved folder. */
export const saveVideo   = (id) => postAction(id, 'save')
/** Delete a video and trigger a replacement download from the feed. */
export const deleteAndReplace = (id) => postAction(id, 'delete-replace')
