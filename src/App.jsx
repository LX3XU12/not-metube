import React, {
  useState, useEffect, useRef, useMemo, useCallback, forwardRef,
} from 'react'
import {
  Play, Volume2, VolumeX, Heart, Trash2, Upload, Download,
  Search, Film, Zap, Clock, X, CheckCircle2, AlertCircle,
  Loader2, Monitor, Link, Bookmark, RotateCcw, HardDrive,
} from 'lucide-react'
import {
  checkStatus, fetchLibrary, fetchStorage, requestDownload, watchProgress,
  removeVideo, markWatched, keepVideo, saveVideo, deleteAndReplace,
} from './api'

// ── Constants ──────────────────────────────────────────────────────────────
const SHORT_LIMIT = 120 // seconds

// ── Utilities ──────────────────────────────────────────────────────────────
function fmtDur(sec) {
  if (!Number.isFinite(sec) || sec <= 0) return '—'
  const h = Math.floor(sec / 3600)
  const m = Math.floor((sec % 3600) / 60)
  const s = Math.floor(sec % 60)
  return h > 0
    ? `${h}:${String(m).padStart(2,'0')}:${String(s).padStart(2,'0')}`
    : `${m}:${String(s).padStart(2,'0')}`
}

function fmtDate(v) {
  if (!v) return ''
  try {
    const d = /^\d{8}$/.test(v)
      ? new Date(v.replace(/(\d{4})(\d{2})(\d{2})/, '$1-$2-$3'))
      : new Date(v)
    return new Intl.DateTimeFormat(undefined, { month:'short', day:'numeric', year:'numeric' }).format(d)
  } catch { return v }
}

function fmtViews(n) {
  if (!n) return ''
  if (n >= 1e9) return `${(n/1e9).toFixed(1)}B views`
  if (n >= 1e6) return `${(n/1e6).toFixed(1)}M views`
  if (n >= 1e3) return `${(n/1e3).toFixed(1)}K views`
  return `${n} views`
}

function fmtBytes(b) {
  if (!b) return ''
  if (b >= 1e9) return `${(b/1e9).toFixed(1)} GB`
  if (b >= 1e6) return `${(b/1e6).toFixed(1)} MB`
  return `${(b/1e3).toFixed(0)} KB`
}

function isYouTubeUrl(u) {
  try {
    const h = new URL(u).hostname.replace('www.', '')
    return h === 'youtube.com' || h === 'youtu.be'
  } catch { return false }
}

function makeLocalId() {
  return `local_${Date.now()}_${Math.random().toString(36).slice(2,7)}`
}

function probeDuration(src) {
  return new Promise(res => {
    const v = document.createElement('video')
    v.preload = 'metadata'; v.muted = true; v.playsInline = true
    v.onloadedmetadata = () => res(Number.isFinite(v.duration) ? v.duration : 0)
    v.onerror = () => res(0)
    v.src = src
  })
}

async function buildLocalEntry(file) {
  const src      = URL.createObjectURL(file)
  const duration = await probeDuration(src)
  return {
    id: makeLocalId(),
    title: file.name.replace(/\.[^.]+$/, ''),
    src, duration,
    kind: duration > 0 && duration < SHORT_LIMIT ? 'short' : 'long',
    origin: 'local', sourceType: 'Local file',
    thumbnail: null, channelName: '', viewCount: 0,
    addedAt: new Date().toISOString(),
  }
}

// ══════════════════════════════════════════════════════════════════════════
// POST-PLAYBACK PROMPT  (Save · Keep · Delete)
// ══════════════════════════════════════════════════════════════════════════
function PostPlayPrompt({ onSave, onKeep, onDelete, compact }) {
  return (
    <div className={`pp-prompt${compact ? ' compact' : ''}`} onClick={e => e.stopPropagation()}>
      <div className="pp-title">Finished watching</div>
      <div className="pp-sub">What should happen to this video?</div>
      <div className="pp-actions">
        <button className="pp-btn save"  onClick={onSave}>
          <Bookmark size={18} /> <span>Save</span><small>Move to Saved</small>
        </button>
        <button className="pp-btn keep"  onClick={onKeep}>
          <RotateCcw size={18} /> <span>Keep</span><small>Recommend again</small>
        </button>
        <button className="pp-btn del"   onClick={onDelete}>
          <Trash2 size={18} /> <span>Delete</span><small>Remove + replace</small>
        </button>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════
// SHORT CARD
// ══════════════════════════════════════════════════════════════════════════
const ShortCard = forwardRef(function ShortCard({ video, isActive, onSave, onKeep, onDeleteReplace, onWatched, style }, ref) {
  const vidRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [muted,   setMuted]   = useState(true)
  const [liked,   setLiked]   = useState(false)
  const [pct,     setPct]     = useState(0)
  const [ended,   setEnded]   = useState(false)

  useEffect(() => {
    const el = vidRef.current
    if (!el) return
    if (isActive) {
      el.play().then(() => setPlaying(true)).catch(() => {})
    } else {
      el.pause(); el.currentTime = 0
      setPlaying(false); setPct(0); setEnded(false)
    }
  }, [isActive])

  const togglePlay = () => {
    const el = vidRef.current
    if (!el || ended) return
    if (el.paused) { el.play().then(() => setPlaying(true)).catch(() => {}) }
    else           { el.pause(); setPlaying(false) }
  }

  const replay = () => {
    const el = vidRef.current
    setEnded(false); setPct(0)
    if (el) { el.currentTime = 0; el.play().then(() => setPlaying(true)).catch(() => {}) }
  }

  return (
    <div className="short-card" ref={ref} style={style}>
      <video
        ref={vidRef}
        src={video.src}
        playsInline muted={muted}
        className="short-video"
        onClick={togglePlay}
        onTimeUpdate={() => {
          const el = vidRef.current
          if (el && el.duration) setPct((el.currentTime / el.duration) * 100)
        }}
        onEnded={() => { setPlaying(false); setEnded(true); onWatched?.(video) }}
      />

      {!playing && !ended && (
        <div className="short-play-hint">
          <Play size={44} fill="white" color="white" />
        </div>
      )}

      <div className="short-gradient" />

      <div className="short-info">
        {video.channelName && <div className="short-channel">{video.channelName}</div>}
        <div className="short-title">{video.title}</div>
        {video.viewCount > 0 && <div className="short-views">{fmtViews(video.viewCount)}</div>}
      </div>

      <div className="short-actions">
        <button className={`short-action${liked ? ' liked' : ''}`} onClick={() => setLiked(!liked)}>
          <Heart size={28} fill={liked ? '#ff0050' : 'none'} />
          <span>{liked ? 'Liked' : 'Like'}</span>
        </button>
        <button className="short-action" onClick={() => setMuted(!muted)}>
          {muted ? <VolumeX size={28} /> : <Volume2 size={28} />}
          <span>{muted ? 'Unmute' : 'Mute'}</span>
        </button>
        <button className="short-action danger" onClick={() => onDeleteReplace(video)}>
          <Trash2 size={28} />
          <span>Delete</span>
        </button>
      </div>

      <div className="short-progress">
        <div className="short-progress-fill" style={{ width: `${pct}%` }} />
      </div>

      {ended && (
        <div className="short-ended">
          <PostPlayPrompt
            compact
            onSave={()   => onSave(video)}
            onKeep={()   => { onKeep(video); replay() }}
            onDelete={() => onDeleteReplace(video)}
          />
          <button className="short-replay" onClick={replay}><RotateCcw size={15} /> Replay</button>
        </div>
      )}
    </div>
  )
})

// ══════════════════════════════════════════════════════════════════════════
// SHORTS VIEW
// ══════════════════════════════════════════════════════════════════════════
function ShortsView({ videos, onSave, onKeep, onDeleteReplace, onWatched }) {
  const containerRef = useRef(null)
  const itemRefs     = useRef([])
  const [active, setActive] = useState(0)
  const [cardH,  setCardH]  = useState(0)

  useEffect(() => {
    const el = containerRef.current
    if (!el) return
    const upd = () => setCardH(el.clientHeight)
    upd()
    const ro = new ResizeObserver(upd)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  useEffect(() => {
    const root = containerRef.current
    if (!root || !cardH) return
    const obs = new IntersectionObserver(entries => {
      entries.forEach(e => { if (e.isIntersecting) setActive(Number(e.target.dataset.idx)) })
    }, { root, threshold: 0.6 })
    itemRefs.current.forEach((el, i) => { if (el) { el.dataset.idx = i; obs.observe(el) } })
    return () => obs.disconnect()
  }, [videos, cardH])

  if (!videos.length) {
    return (
      <div className="empty-view">
        <Zap size={56} opacity={0.3} />
        <p className="empty-title">No Shorts yet</p>
        <p className="empty-sub">Videos under 2 minutes land here automatically</p>
      </div>
    )
  }

  return (
    <div className="shorts-feed" ref={containerRef}>
      <div className="shorts-counter">{active + 1} / {videos.length}</div>
      {videos.map((v, i) => (
        <ShortCard
          key={v.id}
          video={v}
          isActive={active === i}
          onSave={onSave}
          onKeep={onKeep}
          onDeleteReplace={onDeleteReplace}
          onWatched={onWatched}
          style={cardH ? { height: cardH } : undefined}
          ref={el => { itemRefs.current[i] = el }}
        />
      ))}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════
// VIDEO CARD
// ══════════════════════════════════════════════════════════════════════════
function VideoCard({ video, onSelect, onDelete }) {
  const previewRef = useRef(null)
  const [hovered, setHovered] = useState(false)

  useEffect(() => {
    const el = previewRef.current
    if (!el || video.origin !== 'local') return
    if (hovered) { el.currentTime = 8; el.play().catch(() => {}) }
    else         { el.pause(); el.currentTime = 0 }
  }, [hovered, video.origin])

  return (
    <article
      className="video-card"
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
    >
      <div className="card-thumb" onClick={() => onSelect(video)}>
        {video.thumbnail ? (
          <img src={video.thumbnail} alt={video.title} />
        ) : video.origin === 'local' ? (
          <video ref={previewRef} src={video.src} muted playsInline preload="metadata" />
        ) : (
          <div className="card-thumb-empty"><Play size={36} opacity={0.5} /></div>
        )}
        <div className="card-duration">{fmtDur(video.duration)}</div>
        {video.kind === 'short' && <div className="card-kind-badge">Short</div>}
        {video.saved && <div className="card-saved-badge"><Bookmark size={11} /> Saved</div>}
        {video.watched && !video.saved && <div className="card-watched-badge">Watched</div>}
        <div className="card-play-overlay"><Play size={36} fill="white" color="white" /></div>
      </div>

      <div className="card-info">
        <div className="card-info-body">
          <h4 className="card-title" title={video.title}>{video.title}</h4>
          {video.channelName && <p className="card-channel">{video.channelName}</p>}
          <div className="card-meta">
            {video.viewCount > 0 && <span>{fmtViews(video.viewCount)}</span>}
            {video.viewCount > 0 && video.addedAt && <span>·</span>}
            {video.addedAt && <span>{fmtDate(video.addedAt)}</span>}
          </div>
        </div>
        <button className="card-del" onClick={e => { e.stopPropagation(); onDelete(video.id) }} title="Delete">
          <X size={15} />
        </button>
      </div>
    </article>
  )
}

// ══════════════════════════════════════════════════════════════════════════
// GRID VIEW
// ══════════════════════════════════════════════════════════════════════════
function GridView({ videos, onSelect, onDelete, emptyTitle, emptySub }) {
  if (!videos.length) {
    return (
      <div className="empty-view">
        <Monitor size={56} opacity={0.3} />
        <p className="empty-title">{emptyTitle}</p>
        <p className="empty-sub">{emptySub}</p>
      </div>
    )
  }
  return (
    <div className="grid-scroll">
      <div className="video-grid">
        {videos.map(v => <VideoCard key={v.id} video={v} onSelect={onSelect} onDelete={onDelete} />)}
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════
// QUEUE VIEW
// ══════════════════════════════════════════════════════════════════════════
function QueueView({ queue, onDismiss }) {
  if (!queue.length) {
    return (
      <div className="empty-view">
        <Download size={56} opacity={0.3} />
        <p className="empty-title">No downloads yet</p>
        <p className="empty-sub">Paste a YouTube URL in the sidebar to start</p>
      </div>
    )
  }
  return (
    <div className="queue-scroll">
      {queue.map(item => (
        <div key={item.id} className={`queue-item ${item.status}`}>
          {item.thumbnail
            ? <img src={item.thumbnail} alt="" className="queue-thumb" />
            : <div className="queue-thumb-ph"><Link size={18} opacity={0.4} /></div>
          }
          <div className="queue-body">
            <div className="queue-title">{item.title || item.url}</div>
            {item.status === 'queued'      && <div className="queue-st">Waiting in queue…</div>}
            {item.status === 'fetching'    && <div className="queue-st">Getting video info…</div>}
            {item.status === 'processing'  && <div className="queue-st">Processing with ffmpeg…</div>}
            {item.status === 'downloading' && (
              <div>
                <div className="queue-bar-track">
                  <div className="queue-bar-fill" style={{ width: `${item.percent || 0}%` }} />
                </div>
                <div className="queue-meta">{item.percent?.toFixed(1)}% · {item.speed} · ETA {item.eta}</div>
              </div>
            )}
            {item.status === 'done'  && <div className="queue-st success">✓ Downloaded{item.filesize ? ` · ${fmtBytes(item.filesize)}` : ''}</div>}
            {item.status === 'error' && <div className="queue-st err">✗ {item.error}</div>}
          </div>
          <div className="queue-side">
            {['queued','fetching','processing'].includes(item.status) && <Loader2 size={20} className="spin" opacity={0.5} />}
            {item.status === 'downloading' && <Loader2 size={20} className="spin" color="var(--red)" />}
            {item.status === 'done'        && <CheckCircle2 size={20} color="var(--green)" />}
            {item.status === 'error'       && <AlertCircle  size={20} color="#ef4444" />}
            {(item.status === 'done' || item.status === 'error') && (
              <button className="queue-dismiss" onClick={() => onDismiss(item.id)}><X size={15} /></button>
            )}
          </div>
        </div>
      ))}
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════
// VIDEO MODAL
// ══════════════════════════════════════════════════════════════════════════
function VideoModal({ video, onClose, onSave, onKeep, onDeleteReplace, onWatched }) {
  const vidRef = useRef(null)
  const [ended, setEnded] = useState(false)

  useEffect(() => {
    const h = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

  const replay = () => {
    setEnded(false)
    const el = vidRef.current
    if (el) { el.currentTime = 0; el.play().catch(() => {}) }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal-box" onClick={e => e.stopPropagation()}>
        <div className="modal-header">
          <div className="modal-info">
            <h3 className="modal-title">{video.title}</h3>
            <div className="modal-meta">
              {video.channelName && <span>{video.channelName}</span>}
              {video.viewCount > 0 && <span>{fmtViews(video.viewCount)}</span>}
              <span className={`kind-pill ${video.kind}`}>
                {video.kind === 'short' ? '⚡ Short' : '🎬 Long'}
              </span>
              {video.saved && <span className="kind-pill saved">★ Saved</span>}
            </div>
          </div>
          <div className="modal-btns">
            <button className="modal-btn del" onClick={() => { onDeleteReplace(video); onClose() }} title="Delete"><Trash2 size={18} /></button>
            <button className="modal-btn" onClick={onClose}><X size={20} /></button>
          </div>
        </div>
        <div className="modal-stage">
          <video
            ref={vidRef}
            src={video.src}
            controls autoPlay
            className="modal-player"
            onEnded={() => { setEnded(true); onWatched?.(video) }}
          />
          {ended && (
            <div className="modal-ended">
              <PostPlayPrompt
                onSave={()   => { onSave(video); onClose() }}
                onKeep={()   => { onKeep(video); replay() }}
                onDelete={() => { onDeleteReplace(video); onClose() }}
              />
              <button className="short-replay" onClick={replay}><RotateCcw size={15} /> Replay</button>
            </div>
          )}
        </div>
        <div className="modal-footer">
          <span>Duration: {fmtDur(video.duration)}</span>
          <span>Added: {fmtDate(video.addedAt)}</span>
          <span>Source: {video.sourceType}</span>
          {video.filesize && <span>Size: {fmtBytes(video.filesize)}</span>}
        </div>
      </div>
    </div>
  )
}

// ══════════════════════════════════════════════════════════════════════════
// APP ROOT
// ══════════════════════════════════════════════════════════════════════════
export default function App() {
  const [view,     setView]     = useState('browse')
  const [library,  setLibrary]  = useState([])
  const [queue,    setQueue]    = useState([])
  const [search,   setSearch]   = useState('')
  const [modal,    setModal]    = useState(null)
  const [ytUrl,    setYtUrl]    = useState('')
  const [backend,  setBackend]  = useState(null)
  const [storage,  setStorage]  = useState(null)
  const [dragging, setDragging] = useState(false)
  const [toast,    setToast]    = useState(null)
  const fileRef = useRef(null)

  // Replace the server-side portion of the library, preserving local imports
  // (which live only in client state as blob URLs).
  const refresh = useCallback(() => {
    fetchLibrary().then(serverLib => {
      setLibrary(prev => [...prev.filter(v => v.origin === 'local'), ...serverLib])
    }).catch(() => {})
    fetchStorage().then(setStorage).catch(() => {})
  }, [])

  useEffect(() => {
    checkStatus().then(s => {
      setBackend(s)
      if (s.storage) setStorage(s.storage)
      if (s.ok) refresh()
    })
  }, [refresh])

  // Poll so extension auto-downloads, replacements and storage usage stay live.
  // Skip the library refresh while watching Shorts or a modal to avoid resets.
  useEffect(() => {
    if (!backend?.ok) return
    const t = setInterval(() => {
      fetchStorage().then(setStorage).catch(() => {})
      if (view !== 'shorts' && !modal) refresh()
    }, 5000)
    return () => clearInterval(t)
  }, [backend, view, modal, refresh])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return library.filter(v => !q || v.title?.toLowerCase().includes(q) || v.channelName?.toLowerCase().includes(q))
  }, [library, search])

  const feed       = useMemo(() => filtered.filter(v => !v.saved), [filtered])
  const savedList  = useMemo(() => filtered.filter(v =>  v.saved), [filtered])
  const shorts     = useMemo(() => feed.filter(v => v.kind === 'short'), [feed])
  const longs      = useMemo(() => feed.filter(v => v.kind === 'long'),  [feed])
  const activeJobs = queue.filter(d => !['done','error'].includes(d.status)).length

  const toast$ = useCallback((msg, type = 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
  }, [])

  const patchItem = useCallback((id, patch) => {
    setLibrary(prev => prev.map(v => v.id === id ? { ...v, ...patch } : v))
  }, [])

  const isLocal = (v) => v.origin === 'local'

  const handleDelete = useCallback(async (id) => {
    const v = library.find(x => x.id === id)
    if (!v) return
    if (!isLocal(v) && backend?.ok) await removeVideo(id).catch(() => {})
    if (isLocal(v) && v.src?.startsWith('blob:')) URL.revokeObjectURL(v.src)
    setLibrary(prev => prev.filter(x => x.id !== id))
    setModal(m => m?.id === id ? null : m)
    toast$(`"${v.title}" deleted`)
    fetchStorage().then(setStorage).catch(() => {})
  }, [library, backend, toast$])

  // ── Post-playback actions ─────────────────────────────────────────────
  const handleWatched = useCallback((v) => {
    patchItem(v.id, { watched: true })
    if (!isLocal(v) && backend?.ok) markWatched(v.id).catch(() => {})
  }, [backend, patchItem])

  const handleSave = useCallback(async (v) => {
    patchItem(v.id, { saved: true, watched: true })
    if (!isLocal(v) && backend?.ok) {
      const r = await saveVideo(v.id).catch(() => null)
      if (r?.item) patchItem(v.id, r.item)
    }
    toast$(`Saved "${v.title}"`, 'success')
  }, [backend, patchItem, toast$])

  const handleKeep = useCallback((v) => {
    patchItem(v.id, { watched: false, saved: false })
    if (!isLocal(v) && backend?.ok) keepVideo(v.id).catch(() => {})
    toast$(`Kept "${v.title}" in your feed`)
  }, [backend, patchItem, toast$])

  const handleDeleteReplace = useCallback(async (v) => {
    if (isLocal(v) && v.src?.startsWith('blob:')) URL.revokeObjectURL(v.src)
    setLibrary(prev => prev.filter(x => x.id !== v.id))
    setModal(m => m?.id === v.id ? null : m)
    if (!isLocal(v) && backend?.ok) {
      await deleteAndReplace(v.id).catch(() => {})
      setTimeout(refresh, 2000)
      toast$(`Deleted "${v.title}" — fetching a replacement`)
    } else {
      toast$(`Deleted "${v.title}"`)
    }
    fetchStorage().then(setStorage).catch(() => {})
  }, [backend, refresh, toast$])

  const handleDownload = useCallback(async () => {
    const url = ytUrl.trim()
    if (!url) return
    if (!isYouTubeUrl(url))  { toast$('Not a valid YouTube URL', 'error'); return }
    if (!backend?.ok)        { toast$('Backend offline — start the server first', 'error'); return }
    if (!backend?.ytdlp)     { toast$('yt-dlp not found — run: pip install yt-dlp', 'error'); return }
    if (storage?.full)       { toast$('Storage cap reached (5 GB) — downloads paused', 'error'); return }

    let dlId
    try { const r = await requestDownload(url); dlId = r.downloadId }
    catch (e) { toast$(e.status === 507 ? 'Storage cap reached (5 GB) — downloads paused' : 'Could not reach backend', 'error'); return }

    setYtUrl(''); setView('queue')
    setQueue(prev => [{ id: dlId, url, status: 'queued', percent: 0, title: null, thumbnail: null }, ...prev])

    const unsub = watchProgress(dlId, ev => {
      setQueue(prev => prev.map(d => {
        if (d.id !== dlId) return d
        if (ev.type === 'info')       return { ...d, status: 'fetching',     title: ev.title, thumbnail: ev.thumbnail }
        if (ev.type === 'status')     return { ...d, status: 'processing'  }
        if (ev.type === 'progress')   return { ...d, status: 'downloading', percent: ev.percent, speed: ev.speed, eta: ev.eta, total: ev.total }
        if (ev.type === 'complete') {
          setLibrary(p => [ev.entry, ...p])
          toast$(`"${ev.entry.title}" downloaded!`, 'success')
          fetchStorage().then(setStorage).catch(() => {})
          unsub()
          return { ...d, status: 'done', title: ev.entry.title, filesize: ev.entry.filesize }
        }
        if (ev.type === 'error') {
          toast$(`Download failed: ${ev.message}`, 'error'); unsub()
          return { ...d, status: 'error', error: ev.message }
        }
        return d
      }))
    })
  }, [ytUrl, backend, toast$])

  const handleFiles = useCallback(async (files) => {
    const arr = Array.from(files || [])
    if (!arr.length) return
    const entries = []
    for (const f of arr) { try { entries.push(await buildLocalEntry(f)) } catch {} }
    if (entries.length) { setLibrary(prev => [...entries, ...prev]); toast$(`Imported ${entries.length} file${entries.length > 1 ? 's' : ''}`, 'success') }
  }, [toast$])

  return (
    <div
      className="app"
      onDragOver={e => { e.preventDefault(); setDragging(true) }}
      onDragLeave={() => setDragging(false)}
      onDrop={e => { e.preventDefault(); setDragging(false); handleFiles(e.dataTransfer.files) }}
    >
      {/* SIDEBAR */}
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-icon"><Zap size={19} /></div>
          <div>
            <div className="brand-name">Not MeTube</div>
            <div className="brand-tagline">Your private library</div>
          </div>
        </div>

        <div className="sidebar-import">
          <div className="yt-row">
            <input
              className="yt-input"
              value={ytUrl}
              onChange={e => setYtUrl(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && handleDownload()}
              placeholder="Paste YouTube URL…"
            />
            <button className="yt-btn" onClick={handleDownload} disabled={!ytUrl.trim()} title="Download">
              <Download size={17} />
            </button>
          </div>
          <button className="import-btn" onClick={() => fileRef.current?.click()}>
            <Upload size={14} /> Import local file
          </button>
          <input ref={fileRef} type="file" accept="video/*,audio/*" multiple hidden
            onChange={e => { handleFiles(e.target.files); e.target.value = '' }} />
        </div>

        <div className="sidebar-pills">
          {backend && !backend.ok && <div className="spill error"><AlertCircle size={13} /> Backend offline</div>}
          {backend?.ok && !backend.ytdlp && <div className="spill warn"><AlertCircle size={13} /> yt-dlp missing</div>}
          {storage?.full && <div className="spill error"><AlertCircle size={13} /> Storage full — paused</div>}
        </div>

        <nav className="sidebar-nav">
          {[
            { key:'browse', icon:<Film size={17} />,     label:'Browse',      count: feed.length },
            { key:'shorts', icon:<Zap size={17} />,      label:'Shorts',      count: shorts.length },
            { key:'long',   icon:<Clock size={17} />,    label:'Long videos', count: longs.length },
            { key:'saved',  icon:<Bookmark size={17} />, label:'Saved',       count: savedList.length },
            { key:'queue',  icon:<Download size={17} />, label:'Downloads',   count: activeJobs, pulse: true },
          ].map(({ key, icon, label, count, pulse }) => (
            <button key={key} className={`nav-item${view===key?' active':''}`} onClick={() => setView(key)}>
              {icon}<span>{label}</span>
              {(count > 0) && <span className={`nav-badge${pulse&&count>0?' active':''}`}>{count}</span>}
            </button>
          ))}
        </nav>

        {storage && (
          <div className="storage-box">
            <div className="storage-head">
              <span className="storage-label"><HardDrive size={13} /> Storage</span>
              <span className="storage-val">{fmtBytes(storage.used) || '0 B'} / {fmtBytes(storage.cap)}</span>
            </div>
            <div className="storage-track">
              <div
                className={`storage-fill${storage.full ? ' full' : ''}`}
                style={{ width: `${Math.min(100, (storage.used / storage.cap) * 100)}%` }}
              />
            </div>
          </div>
        )}

        <div className="sidebar-stats">
          <div><span className="stat-n">{library.length}</span><span className="stat-l">total</span></div>
          <div><span className="stat-n">{shorts.length}</span><span className="stat-l">shorts</span></div>
          <div><span className="stat-n">{savedList.length}</span><span className="stat-l">saved</span></div>
        </div>
      </aside>

      {/* MAIN */}
      <main className="main">
        {view !== 'shorts' && (
          <div className="content-bar">
            <h2 className="content-title">
              {{ browse:'Browse', long:'Long Videos', saved:'Saved', queue:'Downloads' }[view]}
            </h2>
            {view !== 'queue' && (
              <div className="search-box">
                <Search size={15} />
                <input className="search-input" value={search} onChange={e => setSearch(e.target.value)} placeholder="Search videos…" />
                {search && <button className="search-clear" onClick={() => setSearch('')}><X size={14} /></button>}
              </div>
            )}
          </div>
        )}

        {view === 'browse' && <GridView videos={feed}      onSelect={setModal} onDelete={handleDelete} emptyTitle="Your library is empty" emptySub="Paste a YouTube URL above, or drag & drop video files anywhere" />}
        {view === 'shorts' && <ShortsView videos={shorts} onSave={handleSave} onKeep={handleKeep} onDeleteReplace={handleDeleteReplace} onWatched={handleWatched} />}
        {view === 'long'   && <GridView videos={longs}     onSelect={setModal} onDelete={handleDelete} emptyTitle="No long videos yet" emptySub="Videos 2 minutes or longer will appear here" />}
        {view === 'saved'  && <GridView videos={savedList} onSelect={setModal} onDelete={handleDelete} emptyTitle="Nothing saved yet" emptySub="Pick “Save” after a video finishes to keep it here" />}
        {view === 'queue'  && <QueueView queue={queue} onDismiss={id => setQueue(prev => prev.filter(d => d.id !== id))} />}
      </main>

      {modal && (
        <VideoModal
          video={modal}
          onClose={() => setModal(null)}
          onSave={handleSave}
          onKeep={handleKeep}
          onDeleteReplace={handleDeleteReplace}
          onWatched={handleWatched}
        />
      )}

      {toast && (
        <div className={`toast ${toast.type}`}>
          {toast.type === 'success' && <CheckCircle2 size={15} />}
          {toast.type === 'error'   && <AlertCircle  size={15} />}
          {toast.msg}
        </div>
      )}

      {dragging && (
        <div className="drop-overlay"><Upload size={52} /><span>Drop to import</span></div>
      )}
    </div>
  )
}
