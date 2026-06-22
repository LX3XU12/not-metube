# 🎬 Not MeTube

A private YouTube-style video library. Download YouTube videos by pasting a link,
import local files, and auto-sort everything into Shorts or Long Videos.
Includes a Chrome extension that auto-downloads your YouTube feed.

---

## Features

- **YouTube download** — Paste any URL → real-time progress → added to library  
- **Local import** — Drag & drop or file picker  
- **Auto-sort** — < 2 min = Shorts feed · >= 2 min = Long Videos grid  
- **Shorts feed** — Full-screen vertical scroll player (like YouTube Shorts)  
- **Long videos** — YouTube-style thumbnail grid with hover preview  
- **Download queue** — Live progress bar, speed, ETA  
- **Chrome extension** — Auto-downloads unseen videos from your YouTube feed  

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
├── backend/server.js       Express API + yt-dlp, SSE progress
├── extension/              Chrome MV3 extension
├── src/App.jsx             Full React app (Shorts + Browse + Queue)
├── src/api.js              Frontend API client
└── README.md
```
