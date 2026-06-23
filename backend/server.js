import express from 'express'
import cors from 'cors'
import { spawn, execFile } from 'child_process'
import { promisify } from 'util'
import fsp from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

const execFileAsync = promisify(execFile)
const __dirname = path.dirname(fileURLToPath(import.meta.url))

// ── Config ──────────────────────────────────────────────────────────────────
const DOWNLOADS_DIR = path.join(__dirname, 'downloads')
const SAVED_DIR     = path.join(__dirname, 'saved')
const DB_PATH       = path.join(__dirname, 'library.json')
const PENDING_PATH  = path.join(__dirname, 'pending.json')
const PORT          = process.env.PORT || 3001

const SHORT_LIMIT_SEC  = 120                       // < 2 min = Short, else Long
const TARGET_HEIGHT    = 720                        // download at 720p
const STORAGE_CAP_BYTES = 5 * 1024 * 1024 * 1024   // hard 5 GB cap

await fsp.mkdir(DOWNLOADS_DIR, { recursive: true })
await fsp.mkdir(SAVED_DIR, { recursive: true })

const app = express()

// CORS — reflect any origin (extension + localhost dev). The previous
// `origin: () => true` never invoked the cors callback, hanging every request.
app.use(cors({
  origin: true,
  methods: ['GET', 'POST', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type'],
}))
app.use(express.json())
app.use('/videos', express.static(DOWNLOADS_DIR))
app.use('/saved', express.static(SAVED_DIR))

// ── SSE client registry ───────────────────────────────────────────────────
/** @type {Map<string, Set<import('express').Response>>} */
const sseClients = new Map()
/** Buffer recent events so a subscriber that connects late still sees them. */
const sseBuffer = new Map()

function sse(id, data) {
  const buf = sseBuffer.get(id) || []
  buf.push(data)
  sseBuffer.set(id, buf)
  const clients = sseClients.get(id)
  if (!clients) return
  const payload = `data: ${JSON.stringify(data)}\n\n`
  for (const res of clients) {
    try { res.write(payload) } catch { clients.delete(res) }
  }
}

// ── Library helpers ───────────────────────────────────────────────────────
async function loadLib() {
  try { return JSON.parse(await fsp.readFile(DB_PATH, 'utf-8')) } catch { return [] }
}
async function saveLib(lib) {
  await fsp.writeFile(DB_PATH, JSON.stringify(lib, null, 2), 'utf-8')
}
async function loadPending() {
  try { return JSON.parse(await fsp.readFile(PENDING_PATH, 'utf-8')) } catch { return [] }
}
async function savePending(list) {
  await fsp.writeFile(PENDING_PATH, JSON.stringify(list, null, 2), 'utf-8')
}
function uid() {
  return `nm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}
function usageBytes(lib) {
  return lib.reduce((sum, v) => sum + (v.filesize || 0), 0)
}
function classify(duration) {
  return duration > 0 && duration < SHORT_LIMIT_SEC ? 'short' : 'long'
}
async function storageInfo() {
  const lib = await loadLib()
  const used = usageBytes(lib)
  return { used, cap: STORAGE_CAP_BYTES, full: used >= STORAGE_CAP_BYTES }
}

// ── Core download routine (shared by all download paths) ────────────────────
async function probeInfo(url) {
  const { stdout } = await execFileAsync(
    'yt-dlp', ['--dump-json', '--no-playlist', '--no-warnings', url],
    { timeout: 30_000, maxBuffer: 1024 * 1024 * 32 },
  )
  return JSON.parse(stdout)
}

/**
 * Download a single video at 720p. Enforces the 5 GB storage cap.
 * @param {string} url
 * @param {{ sourceType?: string, sseId?: string, info?: any }} opts
 * @returns {Promise<object>} the created library entry
 */
async function downloadVideo(url, { sourceType = 'YouTube', sseId = null, info = null } = {}) {
  // Enforce storage cap before doing any work.
  const before = await storageInfo()
  if (before.full) {
    const msg = `Storage cap reached (${(STORAGE_CAP_BYTES / 1e9).toFixed(1)} GB) — downloads paused`
    if (sseId) sse(sseId, { type: 'error', message: msg })
    const err = new Error(msg); err.code = 'STORAGE_FULL'; throw err
  }

  if (!info) {
    if (sseId) sse(sseId, { type: 'status', message: 'Fetching video info…' })
    info = await probeInfo(url)
    if (sseId) sse(sseId, { type: 'info', title: info.title, thumbnail: info.thumbnail, duration: info.duration })
  }

  const id       = uid()
  const filename = `${id}.mp4`
  const filepath = path.join(DOWNLOADS_DIR, filename)

  try {
    const proc = spawn('yt-dlp', [
      // Cap at 720p; fall back gracefully if no exact mp4 stream exists.
      '-f', `bestvideo[ext=mp4][height<=${TARGET_HEIGHT}]+bestaudio[ext=m4a]/best[ext=mp4][height<=${TARGET_HEIGHT}]/best[height<=${TARGET_HEIGHT}]/best`,
      '--merge-output-format', 'mp4',
      '--no-playlist', '--newline', '--no-warnings',
      '-o', filepath, url,
    ])

    const parseLine = (line) => {
      const m = line.match(/\[download\]\s+([\d.]+)%\s+of\s+(\S+)\s+at\s+(\S+)\s+ETA\s+(\S+)/i)
      if (m && sseId) sse(sseId, { type: 'progress', percent: parseFloat(m[1]), total: m[2], speed: m[3], eta: m[4] })
      if (sseId && /\[Merger\]|\[ExtractAudio\]|\[ffmpeg\]/i.test(line)) sse(sseId, { type: 'status', message: 'Processing with ffmpeg…' })
    }
    proc.stdout.on('data', d => d.toString().split('\n').forEach(parseLine))
    proc.stderr.on('data', d => d.toString().split('\n').forEach(parseLine))

    await new Promise((ok, fail) => {
      proc.on('close', code => code === 0 ? ok() : fail(new Error(`yt-dlp exited ${code}`)))
      proc.on('error', fail)
    })

    const stats    = await fsp.stat(filepath)
    const duration = info.duration || 0
    const entry = {
      id, title: info.title, duration, kind: classify(duration),
      src: `/videos/${filename}`, filename,
      thumbnail:   info.thumbnail || null,
      youtubeId:   info.id,
      channelName: info.uploader || info.channel || '',
      viewCount:   info.view_count || 0,
      uploadDate:  info.upload_date || '',
      addedAt:     new Date().toISOString(),
      origin:      'youtube',
      sourceType,
      filesize:    stats.size,
      watched:     false,
      saved:       false,
    }

    const lib = await loadLib()
    lib.unshift(entry)
    await saveLib(lib)
    if (sseId) sse(sseId, { type: 'complete', entry })
    return entry
  } catch (err) {
    await fsp.unlink(filepath).catch(() => {})
    if (sseId) sse(sseId, { type: 'error', message: err.message })
    throw err
  }
}

/**
 * Drain the pending feed queue, downloading sequentially while under the
 * storage cap. Used by auto-download (extension feed) and replace-after-delete.
 * @param {number} max  maximum number of videos to pull this round
 */
async function pumpPending(max = Infinity) {
  let pulled = 0
  while (pulled < max) {
    if ((await storageInfo()).full) break
    const pending = await loadPending()
    if (!pending.length) break
    const next = pending.shift()
    await savePending(pending)

    // Skip if it already landed in the library meanwhile.
    const lib = await loadLib()
    if (lib.some(v => v.youtubeId === next.id)) continue

    try {
      await downloadVideo(next.url, { sourceType: 'YouTube auto-download', info: next.info || null })
      pulled++
    } catch (err) {
      if (err.code === 'STORAGE_FULL') {
        // put it back; resume later when space frees up
        const cur = await loadPending(); cur.unshift(next); await savePending(cur)
        break
      }
      console.error(`[pump] ${next.id}:`, err.message)
    }
  }
  return pulled
}

// ── Routes ────────────────────────────────────────────────────────────────

// Health / yt-dlp check + storage usage
app.get('/api/status', async (_req, res) => {
  let ytdlp = false
  try { await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 }); ytdlp = true } catch {}
  res.json({ ok: true, ytdlp, downloadsDir: DOWNLOADS_DIR, storage: await storageInfo() })
})

app.get('/api/storage', async (_req, res) => res.json(await storageInfo()))

// Library
app.get('/api/library', async (_req, res) => res.json(await loadLib()))

app.delete('/api/library/:id', async (req, res) => {
  const lib  = await loadLib()
  const item = lib.find(v => v.id === req.params.id)
  if (!item) return res.status(404).json({ error: 'Not found' })
  if (item.filename) {
    const dir = item.saved ? SAVED_DIR : DOWNLOADS_DIR
    await fsp.unlink(path.join(dir, item.filename)).catch(() => {})
  }
  await saveLib(lib.filter(v => v.id !== req.params.id))
  res.json({ ok: true, storage: await storageInfo() })
})

// Mark watched / keep (stays in feed, recommendable again)
app.post('/api/library/:id/watched', async (req, res) => {
  const lib  = await loadLib()
  const item = lib.find(v => v.id === req.params.id)
  if (!item) return res.status(404).json({ error: 'Not found' })
  item.watched = true
  await saveLib(lib)
  res.json({ ok: true, item })
})

app.post('/api/library/:id/keep', async (req, res) => {
  const lib  = await loadLib()
  const item = lib.find(v => v.id === req.params.id)
  if (!item) return res.status(404).json({ error: 'Not found' })
  // Keep in main feed; reset so it can be recommended/played again.
  item.watched = false
  item.saved   = false
  await saveLib(lib)
  res.json({ ok: true, item })
})

// Save → move file into the Saved folder
app.post('/api/library/:id/save', async (req, res) => {
  const lib  = await loadLib()
  const item = lib.find(v => v.id === req.params.id)
  if (!item) return res.status(404).json({ error: 'Not found' })
  if (!item.saved && item.filename) {
    const from = path.join(DOWNLOADS_DIR, item.filename)
    const to   = path.join(SAVED_DIR, item.filename)
    await fsp.rename(from, to).catch(async (e) => {
      // rename can fail across devices — fall back to copy+unlink
      if (e.code === 'EXDEV') { await fsp.copyFile(from, to); await fsp.unlink(from).catch(() => {}) }
      else throw e
    })
    item.saved = true
    item.src   = `/saved/${item.filename}`
  }
  item.watched = true
  await saveLib(lib)
  res.json({ ok: true, item })
})

// Delete after playback → remove file AND pull a fresh video to replace it
app.post('/api/library/:id/delete-replace', async (req, res) => {
  const lib  = await loadLib()
  const item = lib.find(v => v.id === req.params.id)
  if (!item) return res.status(404).json({ error: 'Not found' })
  if (item.filename) {
    const dir = item.saved ? SAVED_DIR : DOWNLOADS_DIR
    await fsp.unlink(path.join(dir, item.filename)).catch(() => {})
  }
  await saveLib(lib.filter(v => v.id !== req.params.id))
  res.json({ ok: true, storage: await storageInfo() })
  // Replace with one fresh feed video in the background.
  pumpPending(1).catch(err => console.error('[delete-replace] pump:', err.message))
})

// Quick info probe (no download)
app.get('/api/info', async (req, res) => {
  const { url } = req.query
  if (!url) return res.status(400).json({ error: 'url required' })
  try {
    const info = await probeInfo(url)
    res.json({ id: info.id, title: info.title, duration: info.duration, thumbnail: info.thumbnail, uploader: info.uploader || info.channel, viewCount: info.view_count, uploadDate: info.upload_date })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// SSE progress stream (replays buffered events for late subscribers)
app.get('/api/progress/:id', (req, res) => {
  res.writeHead(200, {
    'Content-Type':  'text/event-stream',
    'Cache-Control': 'no-cache',
    'Connection':    'keep-alive',
    'X-Accel-Buffering': 'no',
  })
  res.flushHeaders()

  const { id } = req.params
  if (!sseClients.has(id)) sseClients.set(id, new Set())
  sseClients.get(id).add(res)

  for (const ev of (sseBuffer.get(id) || [])) {
    try { res.write(`data: ${JSON.stringify(ev)}\n\n`) } catch {}
  }

  const hb = setInterval(() => { try { res.write(': ping\n\n') } catch { clearInterval(hb) } }, 20_000)
  req.on('close', () => { clearInterval(hb); sseClients.get(id)?.delete(res) })
})

// Manual download (sidebar / extension single link)
app.post('/api/download', async (req, res) => {
  const { url } = req.body
  if (!url) return res.status(400).json({ error: 'url required' })

  const storage = await storageInfo()
  if (storage.full) return res.status(507).json({ error: 'Storage cap reached — downloads paused', storage })

  const dlId = uid()
  res.json({ downloadId: dlId, status: 'queued' })

  downloadVideo(url, { sourceType: 'YouTube', sseId: dlId })
    .catch(() => {})
    .finally(() => setTimeout(() => { sseClients.delete(dlId); sseBuffer.delete(dlId) }, 60_000))
})

// Extension batch-import → enqueue unseen feed videos, then auto-download
app.post('/api/import-batch', async (req, res) => {
  const { videos = [] } = req.body
  const lib      = await loadLib()
  const knownIds = new Set(lib.map(v => v.youtubeId).filter(Boolean))
  const pending  = await loadPending()
  const pendIds  = new Set(pending.map(v => v.id))

  const fresh = videos.filter(v => v.id && !knownIds.has(v.id) && !pendIds.has(v.id))
  for (const v of fresh) pending.push({ id: v.id, title: v.title || '', url: v.url || `https://www.youtube.com/watch?v=${v.id}` })
  await savePending(pending)

  const storage = await storageInfo()
  res.json({
    total: videos.length,
    queued: fresh.length,
    skipped: videos.length - fresh.length,
    pending: pending.length,
    storageFull: storage.full,
  })

  // Auto-download in the background while under the cap.
  pumpPending().catch(err => console.error('[import-batch] pump:', err.message))
})

app.listen(PORT, () => {
  console.log('\n🎬  Not MeTube backend')
  console.log(`    http://localhost:${PORT}`)
  console.log(`    Downloads → ${DOWNLOADS_DIR}`)
  console.log(`    Saved     → ${SAVED_DIR}`)
  console.log(`    Storage cap: ${(STORAGE_CAP_BYTES / 1e9).toFixed(1)} GB · target ${TARGET_HEIGHT}p\n`)
})
