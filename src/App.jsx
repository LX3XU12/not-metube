import React, {
  useState, useEffect, useRef, useMemo, useCallback, forwardRef,
} from 'react'
import {
  Play, Volume2, VolumeX, Heart, Trash2, Upload, Download,
  Search, Film, Zap, Clock, X, CheckCircle2, AlertCircle,
  Loader2, Monitor, Link,
} from 'lucide-react'
import { checkStatus, fetchLibrary, requestDownload, watchProgress, removeVideo } from './api'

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
// SHORT CARD
// ══════════════════════════════════════════════════════════════════════════
const ShortCard = forwardRef(function ShortCard({ video, isActive, onDelete, style }, ref) {
  const vidRef = useRef(null)
  const [playing, setPlaying] = useState(false)
  const [muted,   setMuted]   = useState(true)
  const [liked,   setLiked]   = useState(false)
  const [pct,     setPct]     = useState(0)

  useEffect(() => {
    const el = vidRef.current
    if (!el) return
    if (isActive) {
      el.play().then(() => setPlaying(true)).catch(() => {})
    } else {
      el.pause(); el.currentTime = 0
      setPlaying(false); setPct(0)
    }
  }, [isActive])

  const togglePlay = () => {
    const el = vidRef.current
    if (!el) return
    if (el.paused) { el.play().then(() => setPlaying(true)).catch(() => {}) }
    else           { el.pause(); setPlaying(false) }
  }

  return (
    <div className="short-card" ref={ref} style={style}>
      <video
        ref={vidRef}
        src={video.src}
        loop playsInline muted={muted}
        className="short-video"
        onClick={togglePlay}
        onTimeUpdate={() => {
          const el = vidRef.current
          if (el && el.duration) setPct((el.currentTime / el.duration) * 100)
        }}
      />

      {!playing && (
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
        <button className="short-action danger" onClick={() => onDelete(video.id)}>
          <Trash2 size={28} />
          <span>Delete</span>
        </button>
      </div>

      <div className="short-progress">
        <div className="short-progress-fill" style={{ width: `${pct}%` }} />
      </div>
    </div>
  )
})

// ══════════════════════════════════════════════════════════════════════════
// SHORTS VIEW
// ══════════════════════════════════════════════════════════════════════════
function ShortsView({ videos, onDelete }) {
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
          onDelete={onDelete}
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
function VideoModal({ video, onClose, onDelete }) {
  useEffect(() => {
    const h = e => e.key === 'Escape' && onClose()
    window.addEventListener('keydown', h)
    return () => window.removeEventListener('keydown', h)
  }, [onClose])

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
            </div>
          </div>
          <div className="modal-btns">
            <button className="modal-btn del" onClick={() => { onDelete(video.id); onClose() }}><Trash2 size={18} /></button>
            <button className="modal-btn" onClick={onClose}><X size={20} /></button>
          </div>
        </div>
        <video src={video.src} controls autoPlay className="modal-player" />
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
  const [dragging, setDragging] = useState(false)
  const [toast,    setToast]    = useState(null)
  const fileRef = useRef(null)

  useEffect(() => {
    checkStatus().then(s => {
      setBackend(s)
      if (s.ok) fetchLibrary().then(lib => setLibrary(lib)).catch(() => {})
    })
  }, [])

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase()
    return library.filter(v => !q || v.title?.toLowerCase().includes(q) || v.channelName?.toLowerCase().includes(q))
  }, [library, search])

  const shorts     = useMemo(() => filtered.filter(v => v.kind === 'short'), [filtered])
  const longs      = useMemo(() => filtered.filter(v => v.kind === 'long'),  [filtered])
  const activeJobs = queue.filter(d => !['done','error'].includes(d.status)).length

  const toast$ = useCallback((msg, type = 'info') => {
    setToast({ msg, type })
    setTimeout(() => setToast(null), 4000)
  }, [])

  const handleDelete = useCallback(async (id) => {
    const v = library.find(x => x.id === id)
    if (!v) return
    if (v.origin !== 'local' && backend?.ok) await removeVideo(id).catch(() => {})
    if (v.origin === 'local' && v.src?.startsWith('blob:')) URL.revokeObjectURL(v.src)
    setLibrary(prev => prev.filter(x => x.id !== id))
    setModal(m => m?.id === id ? null : m)
    toast$(`"${v.title}" deleted`)
  }, [library, backend, toast$])

  const handleDownload = useCallback(async () => {
    const url = ytUrl.trim()
    if (!url) return
    if (!isYouTubeUrl(url))  { toast$('Not a valid YouTube URL', 'error'); return }
    if (!backend?.ok)        { toast$('Backend offline — start the server first', 'error'); return }
    if (!backend?.ytdlp)     { toast$('yt-dlp not found — run: pip install yt-dlp', 'error'); return }

    let dlId
    try { const r = await requestDownload(url); dlId = r.downloadId }
    catch { toast$('Could not reach backend', 'error'); return }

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
        </div>

        <nav className="sidebar-nav">
          {[
            { key:'browse', icon:<Film size={17} />,     label:'Browse',      count: library.length },
            { key:'shorts', icon:<Zap size={17} />,      label:'Shorts',      count: library.filter(v=>v.kind==='short').length },
            { key:'long',   icon:<Clock size={17} />,    label:'Long videos', count: library.filter(v=>v.kind==='long').length },
            { key:'queue',  icon:<Download size={17} />, label:'Downloads',   count: activeJobs, pulse: true },
          ].map(({ key, icon, label, count, pulse }) => (
            <button key={key} className={`nav-item${view===key?' active':''}`} onClick={() => setView(key)}>
              {icon}<span>{label}</span>
              {(count > 0) && <span className={`nav-badge${pulse&&count>0?' active':''}`}>{count}</span>}
            </button>
          ))}
        </nav>

        <div className="sidebar-stats">
          <div><span className="stat-n">{library.length}</span><span className="stat-l">total</span></div>
          <div><span className="stat-n">{library.filter(v=>v.kind==='short').length}</span><span className="stat-l">shorts</span></div>
          <div><span className="stat-n">{library.filter(v=>v.kind==='long').length}</span><span className="stat-l">long</span></div>
        </div>
      </aside>

      {/* MAIN */}
      <main className="main">
        {view !== 'shorts' && (
          <div className="content-bar">
            <h2 className="content-title">
              {{ browse:'Browse', long:'Long Videos', queue:'Downloads' }[view]}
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

        {view === 'browse' && <GridView videos={filtered} onSelect={setModal} onDelete={handleDelete} emptyTitle="Your library is empty" emptySub="Paste a YouTube URL above, or drag & drop video files anywhere" />}
        {view === 'shorts' && <ShortsView videos={shorts} onDelete={handleDelete} />}
        {view === 'long'   && <GridView videos={longs} onSelect={setModal} onDelete={handleDelete} emptyTitle="No long videos yet" emptySub="Videos 2 minutes or longer will appear here" />}
        {view === 'queue'  && <QueueView queue={queue} onDismiss={id => setQueue(prev => prev.filter(d => d.id !== id))} />}
      </main>

      {modal && <VideoModal video={modal} onClose={() => setModal(null)} onDelete={handleDelete} />}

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
