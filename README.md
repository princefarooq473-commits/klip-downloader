# Klip — Self-Hosted Video & Audio Downloader

A clean, ad-free web interface for downloading public video and audio powered by [`yt-dlp`](https://github.com/yt-dlp/yt-dlp) and `ffmpeg`.

## Live & Deploy

- **Live Web UI (GitHub Pages):** https://princefarooq473-commits.github.io/klip-downloader/ *(direct media links & Local Tool work in-browser; connect a backend URL in Settings for streaming-site extraction)*
- **Full Backend on Render:** [![Deploy to Render](https://render.com/images/deploy-to-render-button.svg)](https://render.com/deploy?repo=https://github.com/princefarooq473-commits/klip-downloader)

## Features

- **Paste & Inspect** — fetch title, uploader, thumbnail, duration, subtitles, and available streams before downloading.
- **Modes** — `Auto`, `Video`, `Audio`, and `Mute` (video without audio).
- **Video options** — resolution (`Best` up to `4K` / `2160p`), container (`MP4`, `MKV`, `WebM`), and codec preference (`H.264`, `VP9`, `AV1`).
- **Audio options** — extract to `MP3`, `M4A`, `WAV`, `FLAC`, `Opus`, `OGG`, or original best quality with selectable bitrate.
- **Trim & Subtitles** — optional clip start/end timestamps (`MM:SS` or `HH:MM:SS`), embedded subtitle track selector, and filename templates.
- **Exact stream picker** — inspect all `yt-dlp` streams and download a specific format ID.
- **Live progress & cancel** — background job polling with speed, ETA, progress bar, and instant cancellation.
- **Local Tool** — inspect local video/audio files right in the browser (no upload), render audio waveforms, and export PNG video frame snapshots.
- **Light & dark themes** — persistent preferences and recent download history stored locally in `localStorage`.

## Quick Start

### Requirements

- **Python 3.10+**
- **`yt-dlp`** (installed automatically by `./start.sh`)
- **`ffmpeg`** *(optional, recommended)* — required for merging high-resolution video + audio, converting audio formats (MP3/WAV/FLAC/etc.), subtitle embedding, and clip trimming.

### Run Locally

```bash
cd klip
chmod +x start.sh
./start.sh
```

Then open **http://127.0.0.1:8000** in your browser.

### Environment Variables

| Variable | Default | Purpose |
| --- | --- | --- |
| `HOST` | `127.0.0.1` | Interface to bind |
| `PORT` | `8000` | Port to listen on |
| `KLIP_ALLOW_ORIGIN` | *(unset)* | Optional CORS origin if serving `public/` separately |

## Security Notes

- Binds to `127.0.0.1` by default.
- Validates URLs to allow only `http://` and `https://` public hosts (blocks loopback/private/link-local IP ranges).
- Uses no `shell=True` subprocess calls and strictly whitelists all format, container, codec, bitrate, and timestamp parameters.
- Stores temporary download files in a per-job UUID directory and cleans them up automatically after 30 minutes.

Only download content you have the right or permission to save.
