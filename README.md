# 🎬 Not MeTube

A private YouTube-style video library. Download YouTube videos by pasting a link,
import local files, and auto-sort everything into Shorts or Long Videos.
Includes a Chrome extension that auto-downloads your YouTube feed.

---

## Features

- **YouTube download** — Paste any URL → real-time progress → added to library (always **720p**)
- **Local import** — Drag & drop or file picker
- **Auto-sort** — < 2 min = Shorts feed · ≥ 2 min = Long Videos grid
- **Shorts feed** — Full-screen vertical scroll player (like YouTube Shorts)
- **Long videos** — YouTube-style thumbnail grid with hover preview
- **Download queue** — Live progress bar, speed, ETA
- **Post-playback prompt** — When a video finishes, choose **Save** (move to a Saved folder),
  **Keep** (leave it in the feed to be recommended again), or **Delete** (remove the file and
  automatically pull a fresh video from the feed to replace it)
- **5 GB storage cap** — All downloads pause automatically once the library hits 5 GB; a live
  storage meter in the sidebar shows usage
- **Watched tracking** — Finished videos are flagged so auto-download only grabs unwatched videos
- **Chrome extension** — Auto-downloads unwatched videos from your YouTube feed, plus a
  right-click *“Send to Not MeTube”* and a paste-a-link box in the popup

---

## Prerequisites

### yt-dlp
```bash
pip install yt-dlp          # or: brew install yt-dlp
yt-dlp --version            # verify
```

### ffmpeg (needed by yt-dlp to merge streams)
```bash
brew install ffmpeg         # macOS
sudo apt install ffmpeg     # Ubuntu/Debian
# Windows: https://www.gyan.dev/ffmpeg/builds/
```

---

## Running

```bash
npm install
npm run dev        # starts frontend (port 5173) + backend (port 3001) together
```

Open **http://localhost:5173**

---

## Chrome Extension

1. Open `chrome://extensions`, enable **Developer mode**
2. Click **Load unpacked** → select the `extension/` folder
3. Start the backend (`npm run dev`)
4. Click the extension icon and toggle **Auto-download feed** ON
5. Browse YouTube — new videos download in the background

---

## Project layout

```
not-metube/
├── backend/server.js       Express API + yt-dlp, SSE progress, storage cap, Saved/replace
├── extension/              Chrome MV3 extension (feed grabber + context menu + popup)
├── src/App.jsx             React app (Shorts · Browse · Long · Saved · Queue)
├── src/api.js              Frontend API client
├── test/                   Stub yt-dlp + end-to-end logic test (no YouTube needed)
└── README.md
```

## Testing the core logic

Live YouTube downloads require a real browser/IP (YouTube blocks datacenter IPs). To verify
the download pipeline, categorization, the 5 GB cap, and the Save/Keep/Delete flow **without**
hitting YouTube, a stub `yt-dlp` is included:

```bash
bash test/run-tests.sh     # spins up the backend on :3999 with the stub and asserts behavior
```

## API

| Method | Route                          | Purpose                                            |
|--------|--------------------------------|----------------------------------------------------|
| GET    | `/api/status`                  | health + yt-dlp presence + storage usage           |
| GET    | `/api/storage`                 | `{ used, cap, full }`                               |
| GET    | `/api/library`                 | full library                                       |
| POST   | `/api/download`                | download a URL at 720p (507 when storage is full)  |
| POST   | `/api/import-batch`            | enqueue feed videos + auto-download under the cap   |
| POST   | `/api/library/:id/save`        | move file to the Saved folder                      |
| POST   | `/api/library/:id/keep`        | keep in feed, recommendable again                  |
| POST   | `/api/library/:id/delete-replace` | delete file + pull a replacement from the feed  |
| POST   | `/api/library/:id/watched`     | mark watched                                       |
| DELETE | `/api/library/:id`             | remove from library                                |
| GET    | `/api/progress/:id`            | SSE download progress (buffered for late clients)  |
