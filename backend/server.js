import express from 'express'
import cors from 'cors'
import { spawn, execFile } from 'child_process'
import { promisify } from 'util'
import fsp from 'fs/promises'
import path from 'path'
import { fileURLToPath } from 'url'

const execFileAsync = promisify(execFile)
const __dirname  = path.dirname(fileURLToPath(import.meta.url))

const DOWNLOADS_DIR = path.join(__dirname, 'downloads')
const DB_PATH       = path.join(__dirname, 'library.json')
const PORT          = process.env.PORT || 3001

await fsp.mkdir(DOWNLOADS_DIR, { recursive: true })

const app = express()

app.use(cors({ origin: () => true, methods: ['GET','POST','DELETE','OPTIONS'], allowedHeaders: ['Content-Type'] }))
app.use(express.json())
app.use('/videos', express.static(DOWNLOADS_DIR))

// ── SSE client registry ───────────────────────────────────────────────────
/** @type {Map<string, Set<import('express').Response>>} */
const sseClients = new Map()

function sse(id, data) {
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
function uid() {
  return `nm_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
}

// ── Routes ────────────────────────────────────────────────────────────────

// Health / yt-dlp check
app.get('/api/status', async (_req, res) => {
  let ytdlp = false
  try { await execFileAsync('yt-dlp', ['--version'], { timeout: 5000 }); ytdlp = true } catch {}
  res.json({ ok: true, ytdlp, downloadsDir: DOWNLOADS_DIR })
})

// Library CRUD
app.get('/api/library', async (_req, res) => {
  res.json(await loadLib())
})

app.delete('/api/library/:id', async (req, res) => {
  const lib  = await loadLib()
  const item = lib.find(v => v.id === req.params.id)
  if (!item) return res.status(404).json({ error: 'Not found' })
  if (item.filename) await fsp.unlink(path.join(DOWNLOADS_DIR, item.filename)).catch(() => {})
  await saveLib(lib.filter(v => v.id !== req.params.id))
  res.json({ ok: true })
})

// Quick info probe (no download)
app.get('/api/info', async (req, res) => {
  const { url } = req.query
  if (!url) return res.status(400).json({ error: 'url required' })
  try {
    const { stdout } = await execFileAsync('yt-dlp', ['--dump-json','--no-playlist','--no-warnings', url], { timeout: 30_000 })
    const info = JSON.parse(stdout)
    res.json({ id: info.id, title: info.title, duration: info.duration, thumbnail: info.thumbnail, uploader: info.uploader || info.channel, viewCount: info.view_count, uploadDate: info.upload_date })
  } catch (err) {
    res.status(500).json({ error: err.message })
  }
})

// SSE progress stream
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

  const hb = setInterval(() => { try { res.write(': ping\n\n') } catch { clearInterval(hb) } }, 20_000)
  req.on('close', () => { clearInterval(hb); sseClients.get(id)?.delete(res) })
})

// ── Download endpoint ──────────────────────────────────────────────────────
app.post('/api/download', async (req, res) => {
  const { url } = req.body
  if (!url) return res.status(400).json({ error: 'url required' })

  const id       = uid()
  const filename = `${id}.mp4`
  const filepath = path.join(DOWNLOADS_DIR, filename)

  res.json({ downloadId: id, status: 'queued' })

  // Run async in background
  ;(async () => {
    // 1 — get metadata
    let info
    try {
      sse(id, { type: 'status', message: 'Fetching video info…' })
      const { stdout } = await execFileAsync('yt-dlp', [
        '--dump-json','--no-playlist','--no-warnings', url
      ], { timeout: 30_000 })
      info = JSON.parse(stdout)
      sse(id, { type: 'info', title: info.title, thumbnail: info.thumbnail, duration: info.duration })
    } catch (err) {
      sse(id, { type: 'error', message: `Could not fetch video info: ${err.message}` })
      return
    }

    // 2 — download
    try {
      const proc = spawn('yt-dlp', [
        '-f', 'bestvideo[ext=mp4][height<=1080]+bestaudio[ext=m4a]/best[ext=mp4]/best',
        '--merge-output-format', 'mp4',
        '--no-playlist',
        '--newline',
        '--no-warnings',
        '-o', filepath,
        url,
      ])

      const parseLine = (line) => {
        // "[download]  45.3% of 123.45MiB at 2.10MiB/s ETA 00:45"
        const m = line.match(/\[download\]\s+([\d.]+)%\s+of\s+(\S+)\s+at\s+(\S+)\s+ETA\s+(\S+)/i)
        if (m) sse(id, { type: 'progress', percent: parseFloat(m[1]), total: m[2], speed: m[3], eta: m[4] })
        if (/\[Merger\]|\[ExtractAudio\]|\[ffmpeg\]/i.test(line))
          sse(id, { type: 'status', message: 'Processing with ffmpeg…' })
      }

      proc.stdout.on('data', d => d.toString().split('\n').forEach(parseLine))
      proc.stderr.on('data',  d => d.toString().split('\n').forEach(parseLine))

      await new Promise((ok, fail) => {
        proc.on('close', code => code === 0 ? ok() : fail(new Error(`yt-dlp exited ${code}`)))
        proc.on('error', fail)
      })

      const stats    = await fsp.stat(filepath)
      const duration = info.duration || 0
      const kind     = duration > 0 && duration < 120 ? 'short' : 'long'

      const entry = {
        id, title: info.title, duration, kind,
        src: `/videos/${filename}`, filename,
        thumbnail:   info.thumbnail,
        youtubeId:   info.id,
        channelName: info.uploader || info.channel || '',
        viewCount:   info.view_count  || 0,
        uploadDate:  info.upload_date || '',
        addedAt:     new Date().toISOString(),
        origin:      'youtube',
        sourceType:  'YouTube',
        filesize:    stats.size,
      }

      const lib = await loadLib()
      lib.unshift(entry)
      await saveLib(lib)
      sse(id, { type: 'complete', entry })

    } catch (err) {
      await fsp.unlink(filepath).catch(() => {})
      sse(id, { type: 'error', message: err.message })
    } finally {
      setTimeout(() => sseClients.delete(id), 60_000)
    }
  })()
})

// ── Extension batch-import ─────────────────────────────────────────────────
app.post('/api/import-batch', async (req, res) => {
  const { videos = [] } = req.body
  const lib             = await loadLib()
  const knownIds        = new Set(lib.map(v => v.youtubeId).filter(Boolean))
  const toGet           = videos.filter(v => v.id && !knownIds.has(v.id))

  res.json({ total: videos.length, queued: toGet.length, skipped: videos.length - toGet.length })

  // download sequentially in background
  ;(async () => {
    for (const video of toGet) {
      try {
        const url      = `https://www.youtube.com/watch?v=${video.id}`
        const id       = uid()
        const filename = `${id}.mp4`
        const filepath = path.join(DOWNLOADS_DIR, filename)

        const { stdout } = await execFileAsync('yt-dlp', ['--dump-json','--no-playlist','--no-warnings', url], { timeout: 30_000 })
        const info = JSON.parse(stdout)

        await new Promise((ok, fail) => {
          const p = spawn('yt-dlp', [
            '-f', 'bestvideo[ext=mp4][height<=720]+bestaudio[ext=m4a]/best[ext=mp4]/best',
            '--merge-output-format', 'mp4', '--no-playlist', '--no-warnings',
            '-o', filepath, url,
          ])
          p.on('close', code => code === 0 ? ok() : fail(new Error(`Exit ${code}`)))
          p.on('error', fail)
        })

        const stats    = await fsp.stat(filepath)
        const duration = info.duration || 0
        const kind     = duration > 0 && duration < 120 ? 'short' : 'long'

        const entry = {
          id, title: info.title, duration, kind,
          src: `/videos/${filename}`, filename,
          thumbnail: info.thumbnail, youtubeId: info.id,
          channelName: info.uploader || info.channel || '',
          viewCount: info.view_count || 0, uploadDate: info.upload_date || '',
          addedAt: new Date().toISOString(),
          origin: 'youtube', sourceType: 'YouTube auto-download', filesize: stats.size,
        }

        const current = await loadLib()
        current.unshift(entry)
        await saveLib(current)

      } catch (err) {
        console.error(`[batch] ${video.id}:`, err.message)
      }
    }
  })()
})

app.listen(PORT, () => {
  console.log('\n🎬  Not MeTube backend')
  console.log(`    http://localhost:${PORT}`)
  console.log(`    Downloads → ${DOWNLOADS_DIR}\n`)
})
