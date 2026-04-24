# CoverArt Manager

A local web-based toolkit for managing album cover art across your music library. Scan multiple folders, auto-download art from MusicBrainz/Deezer/iTunes, embed into audio files, or manually browse and apply your own — all without modifying any metadata besides the cover art picture tag.

## Features

### 🔍 Auto Scan (Multi-Folder)
- Enter one or more folder paths (one per line) to scan simultaneously
- Recursively scan with nested subfolders — results merged across all paths
- Classify folders as **Album** (≥80% same album tag) or **Mixed/Compilation**
- Album folders: download art → embed in all tracks + save `cover.jpg`
- Mixed folders: rename folder art to `.old_art` → embed per-track art individually
- Dry run mode to preview changes before committing
- Full before/after report with per-file size comparisons
- Export reports as CSV or JSON

### ✕ Remove Art
- Strip embedded cover art from all audio files in a folder
- Rename external art files (`cover.jpg`, `folder.jpg`, etc.) to `.old_art`
- Per-file size comparison report

### 🎨 Manual Art
- **Tree Browser**: Navigate your music folder, expand subfolders, select individual files or entire folders
- **Auto-Fetch**: Automatically detect artist/album from selected files and search all services — shows grouped results per unique album
- **Search**: Manual search by artist + album across MusicBrainz/CAA, Deezer, iTunes
- **Upload**: Drag & drop or browse for any image
- Apply to selected tracks, save as folder art, or both

### 🌗 Theme
- Light and dark mode with high-contrast monochrome design
- System preference detection with manual toggle
- Persists across sessions

### 💾 Session Persistence
- All settings, folder paths, and toggle states saved automatically to localStorage
- Active tab restored on page reload
- Completed reports saved to disk and survive server restarts
- Report history accessible via API

### 📋 Operation Logging
- All operations logged to daily log files in `data/logs/`
- Format: `[timestamp] [LEVEL] [CATEGORY] message | {details}`
- Operations visually separated with borders for easy scanning
- Levels: INFO, WARN, ERROR, SUCCESS

## Prerequisites

- **Node.js** ≥ 16.x (download from [nodejs.org](https://nodejs.org))
- **npm** (comes with Node.js)
- **Windows Build Tools** (for `node-taglib-sharp` native module)
  - Run: `npm install --global windows-build-tools` (admin PowerShell)
  - Or install Visual Studio Build Tools with "Desktop development with C++"

## Installation

```bash
# 1. Clone or download the repository
git clone <your-repo-url> CoverArt
cd CoverArt

# 2. Install dependencies
npm install

# 3. Start the server
node server.js

# 4. Open in your browser
# http://localhost:8765
```

### Keyboard Shortcuts

| Shortcut | Action |
|----------|--------|
| `Ctrl+Enter` | Start scan (in folder paths textarea) |
| `Enter` | Browse tree / start search |

### Troubleshooting

| Issue | Fix |
|-------|-----|
| `EACCES` on startup | Port conflict — server uses port 8765 bound to 127.0.0.1 |
| `sharp` install fails | Run `npm rebuild sharp` |
| `node-taglib-sharp` fails | Install Windows Build Tools (see prerequisites) |
| Server won't start | Try `npm install` again, check Node.js ≥ 16 |
| Process appears stuck | API lookups are rate-limited (~1 req/sec for MusicBrainz). Check `data/logs/` for activity. All requests have a 15s timeout. |

## Supported Audio Formats

MP3, FLAC, M4A, OGG, Opus, WMA, AAC

## Cover Art Sources

| Service | Auth Required | Rate Limit | Timeout |
|---------|--------------|-----------|---------|
| MusicBrainz / Cover Art Archive | None (User-Agent) | ~1 req/sec | 15s |
| iTunes Search API | None | ~20 req/min | 15s |
| Deezer API | None | Conservative throttle | 15s |

All images are normalized to JPEG, max 1000×1000 pixels.

## Safety Guarantees

- **Only the picture/cover art tag is modified** — no other metadata is ever touched
- **No files are deleted** — external art is renamed to `.old_art`, not removed
- **No folder/file structure changes** — only `cover.jpg` may be created
- **Album name cleaning** — junk suffixes stripped before API lookups
- **Dry run available** — preview all changes before committing
- **Request timeouts** — all API calls time out after 15 seconds to prevent hangs

## Project Structure

```
CoverArt/
├── server.js                  # Express server (port 8765)
├── package.json               # Dependencies
├── .gitignore                 # Git ignore rules
├── data/                      # Persisted data (auto-created, git-ignored)
│   ├── logs/                  # Daily operation log files (YYYY-MM-DD.log)
│   └── reports/               # JSON reports from completed operations
├── routes/
│   └── api.js                 # REST API endpoints
├── services/
│   ├── analyzer.js            # Album detection / folder classification
│   ├── artOperations.js       # Auto scan processing logic
│   ├── coverArtResolver.js    # Cascading fallback + album cleaning + cache
│   ├── deezer.js              # Deezer API service (with timeout)
│   ├── embedder.js            # Embed / read / remove cover art
│   ├── itunes.js              # iTunes Search API service (with timeout)
│   ├── logger.js              # File-based daily-rotating logger
│   ├── musicbrainz.js         # MusicBrainz / CAA service (with timeout)
│   ├── rateLimiter.js         # Token-bucket rate limiter
│   ├── reporter.js            # Report generation + CSV export
│   └── scanner.js             # Recursive folder scanner
└── public/
    ├── index.html             # Single-page application
    ├── css/style.css          # Themed styles (light + dark)
    └── js/app.js              # Client-side logic + session persistence
```

## API Reference

| Method | Endpoint | Description |
|--------|----------|-------------|
| `POST` | `/api/scan` | Recursive scan + album analysis (single path) |
| `POST` | `/api/process` | Start auto cover art processing (supports `paths` array) |
| `GET` | `/api/status/:id` | Poll operation progress |
| `GET` | `/api/report/:id` | Get full report JSON (persisted to disk) |
| `GET` | `/api/report/:id/csv` | Download report as CSV |
| `POST` | `/api/cancel/:id` | Cancel in-progress operation |
| `GET` | `/api/history` | List all saved reports |
| `POST` | `/api/remove-art` | Remove all art from folder |
| `POST` | `/api/search-art` | Search services for art thumbnails |
| `POST` | `/api/apply-art` | Apply image to selected tracks |
| `POST` | `/api/browse` | Browse folder tree for file selection |
| `POST` | `/api/scan-folder` | Scan single folder (non-recursive) |

## Configuration

The server runs on `http://localhost:8765` by default. To change the port, edit `server.js`:

```javascript
const PORT = 8765; // Change this
```

## License

MIT
