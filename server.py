#!/usr/bin/env python3
"""Klip — lightweight self-hosted video & audio downloader backend.

Uses only Python's standard library for HTTP serving plus yt-dlp (and ffmpeg
when installed) for media extraction, muxing, and audio conversion.
"""

from __future__ import annotations

import ipaddress
import json
import mimetypes
import os
import re
import shutil
import socket
import subprocess
import tempfile
import threading
import time
import urllib.parse
import uuid
from dataclasses import dataclass, field
from http import HTTPStatus
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from typing import Any

try:
    import yt_dlp
    from yt_dlp.utils import DownloadError
except ImportError as exc:  # pragma: no cover
    raise SystemExit(
        "yt-dlp is required. Install it with: python3 -m pip install yt-dlp"
    ) from exc

BASE_DIR = Path(__file__).resolve().parent
PUBLIC_DIR = (BASE_DIR / "public").resolve()
TMP_ROOT = Path(tempfile.gettempdir()) / "klip_jobs"
TMP_ROOT.mkdir(parents=True, exist_ok=True)

JOB_TTL_SECONDS = 30 * 60
CLEANUP_INTERVAL_SECONDS = 60
MAX_REQUEST_BODY_BYTES = 64 * 1024

ALLOWED_MODES = {"auto", "video", "audio", "mute"}
ALLOWED_VIDEO_QUALITIES = {"best", "2160", "1440", "1080", "720", "480", "360"}
ALLOWED_VIDEO_CONTAINERS = {"mp4", "mkv", "webm"}
ALLOWED_VIDEO_CODECS = {"auto", "h264", "vp9", "av1"}
ALLOWED_AUDIO_FORMATS = {"best", "mp3", "m4a", "wav", "flac", "opus", "ogg"}
ALLOWED_AUDIO_BITRATES = {"best", "320", "256", "192", "128", "96"}
ALLOWED_FILENAME_STYLES = {"pretty", "classic", "nerdy"}

FORMAT_ID_RE = re.compile(r"^[A-Za-z0-9_+.-]{1,64}$")
SUB_LANG_RE = re.compile(r"^[A-Za-z]{2,3}(?:-[A-Za-z0-9]{2,8})?$")
SAFE_JOB_ID_RE = re.compile(r"^[0-9a-f]{32}$")


class JobCancelled(Exception):
    """Raised inside yt-dlp progress hooks when a user cancels a job."""


class BadRequestError(Exception):
    """User-facing HTTP 400 validation error."""


def detect_ffmpeg() -> tuple[bool, str | None]:
    path = shutil.which("ffmpeg")
    if not path:
        return False, None
    try:
        out = subprocess.check_output(
            [path, "-version"],
            stderr=subprocess.STDOUT,
            text=True,
            timeout=5,
        )
        first = out.splitlines()[0] if out else "installed"
        m = re.search(r"ffmpeg version\s+(\S+)", first)
        return True, m.group(1) if m else first[:40]
    except Exception:
        return True, "installed"


FFMPEG_AVAILABLE, FFMPEG_VERSION = detect_ffmpeg()


def validate_public_url(raw_url: str) -> str:
    if not isinstance(raw_url, str):
        raise BadRequestError("Please enter a valid URL.")
    url = raw_url.strip()
    if not url or len(url) > 2048:
        raise BadRequestError("Please enter a valid URL.")
    if url.startswith("-"):
        raise BadRequestError("URL cannot start with '-'.")
    parsed = urllib.parse.urlsplit(url)
    if parsed.scheme not in ("http", "https"):
        raise BadRequestError("Only http:// and https:// URLs are supported.")
    hostname = parsed.hostname
    if not hostname:
        raise BadRequestError("URL is missing a hostname.")

    # Reject localhost / private / link-local / reserved targets (SSRF protection).
    if hostname.lower() in {"localhost", "localhost.localdomain"}:
        raise BadRequestError("Local or private network URLs are not allowed.")
    try:
        infos = socket.getaddrinfo(hostname, parsed.port or (443 if parsed.scheme == "https" else 80))
    except socket.gaierror:
        raise BadRequestError("Could not resolve that hostname. Check the URL and try again.")
    for info in infos:
        ip_str = info[4][0]
        try:
            ip = ipaddress.ip_address(ip_str)
        except ValueError:
            continue
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            raise BadRequestError("Local or private network URLs are not allowed.")
    return url


def parse_timestamp(value: Any) -> float | None:
    if value is None or value == "":
        return None
    if not isinstance(value, str):
        raise BadRequestError("Trim timestamps must be formatted like 01:30 or 00:01:30.")
    text = value.strip()
    if not text:
        return None
    if re.fullmatch(r"\d+(?:\.\d+)?", text):
        return float(text)
    parts = text.split(":")
    if len(parts) not in (2, 3):
        raise BadRequestError(f"Invalid timestamp '{text}'. Use MM:SS or HH:MM:SS.")
    try:
        nums = [float(p) for p in parts]
    except ValueError:
        raise BadRequestError(f"Invalid timestamp '{text}'. Use MM:SS or HH:MM:SS.")
    if any(n < 0 for n in nums):
        raise BadRequestError("Timestamps cannot be negative.")
    if len(nums) == 2:
        return nums[0] * 60 + nums[1]
    return nums[0] * 3600 + nums[1] * 60 + nums[2]


def sanitize_download_filename(name: str) -> str:
    # Keep readable characters while stripping control chars and path separators.
    cleaned = re.sub(r'[\r\n\x00-\x1f\x7f<>:"/\\|?*]+', "_", name).strip(" .")
    if not cleaned:
        cleaned = "media_download"
    if len(cleaned) > 180:
        stem, dot, ext = cleaned.rpartition(".")
        if dot and len(ext) <= 10:
            cleaned = stem[: 175 - len(ext)] + "." + ext
        else:
            cleaned = cleaned[:180]
    return cleaned


def human_safe_error(err: Exception) -> str:
    msg = str(err)
    msg = re.sub(r"\x1b\[[0-9;]*m", "", msg)
    msg = re.sub(r"^ERROR:\s*", "", msg).strip()
    if "Sign in to confirm" in msg or "cookies" in msg.lower():
        return "This site asked for sign-in verification, which this server cannot bypass."
    if "Private video" in msg:
        return "This media is private or requires login."
    if "Unsupported URL" in msg:
        return "That URL is not supported by yt-dlp."
    if "Video unavailable" in msg:
        return "This media is unavailable or has been removed."
    if len(msg) > 260:
        msg = msg[:257] + "..."
    return msg or "Failed to process media URL."


def summarize_formats(raw_formats: list[dict[str, Any]] | None) -> list[dict[str, Any]]:
    if not raw_formats:
        return []
    items: list[dict[str, Any]] = []
    for f in raw_formats:
        fid = str(f.get("format_id") or "")
        ext = str(f.get("ext") or "")
        if not fid or ext == "mhtml":
            continue
        vcodec = f.get("vcodec") or "none"
        acodec = f.get("acodec") or "none"
        if vcodec == "none" and acodec == "none":
            continue
        height = f.get("height")
        fps = f.get("fps")
        abr = f.get("abr")
        tbr = f.get("tbr")
        size = f.get("filesize") or f.get("filesize_approx")
        kind = (
            "video+audio"
            if vcodec != "none" and acodec != "none"
            else ("video" if vcodec != "none" else "audio")
        )
        items.append(
            {
                "id": fid,
                "ext": ext,
                "kind": kind,
                "resolution": f"{height}p" if height else (f.get("resolution") or "audio"),
                "height": height or 0,
                "fps": int(fps) if isinstance(fps, (int, float)) and fps else None,
                "vcodec": None if vcodec == "none" else vcodec.split(".")[0],
                "acodec": None if acodec == "none" else acodec.split(".")[0],
                "abr": round(abr) if isinstance(abr, (int, float)) and abr else None,
                "tbr": round(tbr) if isinstance(tbr, (int, float)) and tbr else None,
                "filesize": int(size) if isinstance(size, (int, float)) and size > 0 else None,
                "note": str(f.get("format_note") or ""),
            }
        )
    # Sort: video+audio and higher resolution first, then audio by bitrate.
    items.sort(
        key=lambda x: (
            0 if x["kind"] == "video+audio" else (1 if x["kind"] == "video" else 2),
            -(x["height"] or 0),
            -(x["fps"] or 0),
            -(x["abr"] or x["tbr"] or 0),
        )
    )
    return items[:40]


def extract_media_info(url: str) -> dict[str, Any]:
    ydl_opts: dict[str, Any] = {
        "quiet": True,
        "no_warnings": True,
        "noplaylist": True,
        "skip_download": True,
        "socket_timeout": 20,
        "extract_flat": False,
    }
    with yt_dlp.YoutubeDL(ydl_opts) as ydl:
        info = ydl.extract_info(url, download=False)
    if not info:
        raise BadRequestError("No media found at that URL.")
    if info.get("_type") == "playlist" and info.get("entries"):
        first = next((e for e in info["entries"] if e), None)
        if not first:
            raise BadRequestError("Playlist appears to be empty.")
        info = first

    raw_subs = info.get("subtitles") or {}
    sub_langs = sorted([k for k in raw_subs.keys() if SUB_LANG_RE.match(k)])[:20]

    formats = summarize_formats(info.get("formats"))
    heights = sorted({f["height"] for f in formats if f["height"]}, reverse=True)

    return {
        "id": info.get("id") or "",
        "title": info.get("title") or "Untitled media",
        "uploader": info.get("uploader") or info.get("channel") or info.get("extractor_key") or "",
        "extractor": info.get("extractor_key") or info.get("extractor") or "Web",
        "webpageUrl": info.get("webpage_url") or url,
        "thumbnail": info.get("thumbnail") or "",
        "duration": info.get("duration"),
        "viewCount": info.get("view_count"),
        "uploadDate": info.get("upload_date") or "",
        "isLive": bool(info.get("is_live")),
        "description": (info.get("description") or "")[:240],
        "availableHeights": heights,
        "subtitles": sub_langs,
        "formats": formats,
        "hasVideo": any(f["kind"] in ("video", "video+audio") for f in formats) or not formats,
        "hasAudio": any(f["kind"] in ("audio", "video+audio") for f in formats) or not formats,
    }


@dataclass
class Job:
    id: str
    url: str
    workdir: Path
    created_at: float = field(default_factory=time.time)
    updated_at: float = field(default_factory=time.time)
    status: str = "queued"  # queued | downloading | processing | ready | error | canceled
    stage: str = "Preparing..."
    progress: float = 0.0
    speed: str | None = None
    eta: str | None = None
    title: str = ""
    filename: str | None = None
    file_path: Path | None = None
    file_size: int | None = None
    error: str | None = None
    cancel_event: threading.Event = field(default_factory=threading.Event)

    def to_dict(self) -> dict[str, Any]:
        return {
            "id": self.id,
            "status": self.status,
            "stage": self.stage,
            "progress": round(self.progress, 1),
            "speed": self.speed,
            "eta": self.eta,
            "title": self.title,
            "filename": self.filename,
            "fileSize": self.file_size,
            "error": self.error,
        }


JOBS: dict[str, Job] = {}
JOBS_LOCK = threading.Lock()


def format_speed(val: float | None) -> str | None:
    if not val or val <= 0:
        return None
    units = ["B/s", "KB/s", "MB/s", "GB/s"]
    idx = 0
    while val >= 1024 and idx < len(units) - 1:
        val /= 1024
        idx += 1
    return f"{val:.1f} {units[idx]}"


def format_eta(seconds: float | None) -> str | None:
    if seconds is None or seconds < 0:
        return None
    s = int(seconds)
    m, s = divmod(s, 60)
    h, m = divmod(m, 60)
    if h > 0:
        return f"{h:d}:{m:02d}:{s:02d}"
    return f"{m:d}:{s:02d}"


def build_outtmpl(workdir: Path, style: str) -> str:
    if style == "classic":
        return str(workdir / "%(title).120B [%(id)s].%(ext)s")
    if style == "nerdy":
        return str(workdir / "%(uploader).40B - %(title).100B [%(id)s].%(ext)s")
    return str(workdir / "%(title).140B.%(ext)s")


def build_video_selector(quality: str, codec: str, mute: bool, container: str) -> str:
    height_filter = "" if quality == "best" else f"[height<={quality}]"
    codec_filter = ""
    if codec == "h264":
        codec_filter = "[vcodec^=avc1]"
    elif codec == "vp9":
        codec_filter = "[vcodec^=vp9]"
    elif codec == "av1":
        codec_filter = "[vcodec^=av01]"

    if mute:
        if codec_filter:
            return f"bv*{height_filter}{codec_filter}/bv*{height_filter}/bv*"
        return f"bv*{height_filter}/bv*"

    if not FFMPEG_AVAILABLE:
        return f"b{height_filter}[ext={container}]/b{height_filter}/b"

    audio_part = "ba[ext=m4a]/ba" if container == "mp4" else "ba"
    if codec_filter:
        return (
            f"bv*{height_filter}{codec_filter}+{audio_part}/"
            f"bv*{height_filter}+{audio_part}/"
            f"b{height_filter}/b"
        )
    return f"bv*{height_filter}+{audio_part}/b{height_filter}/b"


def build_ydl_options(job: Job, params: dict[str, Any]) -> dict[str, Any]:
    mode = params["mode"]
    quality = params["quality"]
    container = params["container"]
    codec = params["codec"]
    audio_format = params["audioFormat"]
    audio_bitrate = params["audioBitrate"]
    format_id = params.get("formatId")
    filename_style = params["filenameStyle"]
    subtitle_lang = params.get("subtitleLang")
    trim_start = params.get("trimStart")
    trim_end = params.get("trimEnd")

    def progress_hook(d: dict[str, Any]) -> None:
        if job.cancel_event.is_set():
            raise JobCancelled()
        status = d.get("status")
        job.updated_at = time.time()
        info_dict = d.get("info_dict") or {}
        if info_dict.get("title") and not job.title:
            job.title = str(info_dict["title"])
        if status == "downloading":
            total = d.get("total_bytes") or d.get("total_bytes_estimate") or 0
            downloaded = d.get("downloaded_bytes") or 0
            pct = (downloaded / total * 100.0) if total else job.progress
            job.status = "downloading"
            job.stage = "Downloading media stream..."
            job.progress = min(98.0, max(0.0, pct))
            job.speed = format_speed(d.get("speed"))
            job.eta = format_eta(d.get("eta"))
        elif status == "finished":
            job.status = "processing"
            job.stage = "Finalizing file..."
            job.progress = 99.0
            job.speed = None
            job.eta = None

    def postprocessor_hook(d: dict[str, Any]) -> None:
        if job.cancel_event.is_set():
            raise JobCancelled()
        job.updated_at = time.time()
        if d.get("status") == "started":
            job.status = "processing"
            pp = d.get("postprocessor") or "processing"
            job.stage = f"Converting / muxing ({pp})..."
            job.progress = 99.0

    opts: dict[str, Any] = {
        "outtmpl": build_outtmpl(job.workdir, filename_style),
        "noplaylist": True,
        "quiet": True,
        "no_warnings": True,
        "socket_timeout": 30,
        "retries": 3,
        "fragment_retries": 3,
        "progress_hooks": [progress_hook],
        "postprocessor_hooks": [postprocessor_hook],
        "restrictfilenames": False,
        "windowsfilenames": True,
    }

    postprocessors: list[dict[str, Any]] = []

    if format_id:
        opts["format"] = format_id
        if mode == "video" and FFMPEG_AVAILABLE and "+" in format_id:
            opts["merge_output_format"] = container
    elif mode == "audio":
        opts["format"] = "ba/b"
        if audio_format != "best":
            if not FFMPEG_AVAILABLE:
                raise BadRequestError(
                    "ffmpeg is required to convert audio formats. Choose 'best' or install ffmpeg."
                )
            pp_audio: dict[str, Any] = {
                "key": "FFmpegExtractAudio",
                "preferredcodec": audio_format,
            }
            if audio_bitrate != "best" and audio_format in {"mp3", "m4a", "opus", "ogg"}:
                pp_audio["preferredquality"] = audio_bitrate
            else:
                pp_audio["preferredquality"] = "0"
            postprocessors.append(pp_audio)
    elif mode == "mute":
        opts["format"] = build_video_selector(quality, codec, mute=True, container=container)
        if FFMPEG_AVAILABLE:
            opts["merge_output_format"] = container
    else:
        # auto or video
        opts["format"] = build_video_selector(quality, codec, mute=False, container=container)
        if FFMPEG_AVAILABLE:
            opts["merge_output_format"] = container

    if subtitle_lang and mode in ("auto", "video") and FFMPEG_AVAILABLE:
        opts["writesubtitles"] = True
        opts["subtitleslangs"] = [subtitle_lang]
        opts["subtitlesformat"] = "srt/vtt/best"
        postprocessors.append({"key": "FFmpegEmbedSubtitle"})

    if postprocessors:
        opts["postprocessors"] = postprocessors

    if trim_start is not None or trim_end is not None:
        if not FFMPEG_AVAILABLE:
            raise BadRequestError("ffmpeg is required for clip trimming.")
        start_val = trim_start if trim_start is not None else 0.0
        end_val = trim_end if trim_end is not None else float("inf")
        if trim_end is not None and end_val <= start_val:
            raise BadRequestError("Trim end time must be after start time.")
        opts["download_ranges"] = yt_dlp.utils.download_range_func(None, [(start_val, end_val)])
        opts["force_keyframes_at_cuts"] = True

    return opts


def run_download_job(job: Job, params: dict[str, Any]) -> None:
    try:
        opts = build_ydl_options(job, params)
        with yt_dlp.YoutubeDL(opts) as ydl:
            info = ydl.extract_info(job.url, download=True)
            if info and info.get("title"):
                job.title = str(info["title"])

        if job.cancel_event.is_set():
            raise JobCancelled()

        candidates = [
            p for p in job.workdir.iterdir()
            if p.is_file() and not p.name.endswith((".part", ".ytdl", ".temp"))
        ]
        # Prefer the largest non-subtitle media file if multiple exist.
        media_files = [
            p for p in candidates
            if p.suffix.lower() not in {".srt", ".vtt", ".ass", ".jpg", ".webp", ".png", ".json"}
        ]
        chosen_pool = media_files or candidates
        if not chosen_pool:
            raise RuntimeError("No output file was produced.")
        chosen = max(chosen_pool, key=lambda p: p.stat().st_size)

        job.file_path = chosen
        job.filename = sanitize_download_filename(chosen.name)
        job.file_size = chosen.stat().st_size
        job.progress = 100.0
        job.speed = None
        job.eta = None
        job.stage = "Ready to save"
        job.status = "ready"
        job.updated_at = time.time()
    except JobCancelled:
        job.status = "canceled"
        job.stage = "Canceled"
        job.error = None
        job.updated_at = time.time()
        shutil.rmtree(job.workdir, ignore_errors=True)
    except BadRequestError as exc:
        job.status = "error"
        job.stage = "Invalid options"
        job.error = str(exc)
        job.updated_at = time.time()
        shutil.rmtree(job.workdir, ignore_errors=True)
    except DownloadError as exc:
        job.status = "error"
        job.stage = "Download failed"
        job.error = human_safe_error(exc)
        job.updated_at = time.time()
        shutil.rmtree(job.workdir, ignore_errors=True)
    except Exception as exc:
        job.status = "error"
        job.stage = "Unexpected error"
        job.error = human_safe_error(exc)
        job.updated_at = time.time()
        shutil.rmtree(job.workdir, ignore_errors=True)


def cleanup_loop() -> None:
    while True:
        time.sleep(CLEANUP_INTERVAL_SECONDS)
        cutoff = time.time() - JOB_TTL_SECONDS
        expired_ids: list[str] = []
        with JOBS_LOCK:
            for jid, job in JOBS.items():
                if job.status in {"ready", "error", "canceled"} and job.updated_at < cutoff:
                    expired_ids.append(jid)
            for jid in expired_ids:
                job = JOBS.pop(jid)
                shutil.rmtree(job.workdir, ignore_errors=True)


class KlipHandler(BaseHTTPRequestHandler):
    server_version = "Klip/1.0"

    def log_message(self, format: str, *args: Any) -> None:
        # Concise request logging.
        print(f"[{self.log_date_time_string()}] {format % args}", flush=True)

    def _set_security_headers(self) -> None:
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("X-Frame-Options", "SAMEORIGIN")
        self.send_header("Referrer-Policy", "no-referrer")
        origin = os.environ.get("KLIP_ALLOW_ORIGIN")
        if origin:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Access-Control-Allow-Methods", "GET, POST, OPTIONS")
            self.send_header("Access-Control-Allow-Headers", "Content-Type")

    def _send_json(self, status: int, payload: dict[str, Any]) -> None:
        body = json.dumps(payload).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self._set_security_headers()
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict[str, Any]:
        raw_len = self.headers.get("Content-Length")
        if not raw_len:
            raise BadRequestError("Empty request body.")
        try:
            length = int(raw_len)
        except ValueError:
            raise BadRequestError("Invalid Content-Length header.")
        if length <= 0 or length > MAX_REQUEST_BODY_BYTES:
            raise BadRequestError("Request body size out of range.")
        raw = self.rfile.read(length)
        try:
            data = json.loads(raw.decode("utf-8"))
        except Exception:
            raise BadRequestError("Body must be valid JSON.")
        if not isinstance(data, dict):
            raise BadRequestError("JSON payload must be an object.")
        return data

    def do_OPTIONS(self) -> None:
        self.send_response(HTTPStatus.NO_CONTENT)
        self._set_security_headers()
        self.end_headers()

    def do_GET(self) -> None:
        path = urllib.parse.urlsplit(self.path).path

        if path == "/api/health":
            self._send_json(
                HTTPStatus.OK,
                {
                    "ok": True,
                    "ytdlpVersion": yt_dlp.version.__version__,
                    "ffmpegAvailable": FFMPEG_AVAILABLE,
                    "ffmpegVersion": FFMPEG_VERSION,
                },
            )
            return

        m_job = re.fullmatch(r"/api/jobs/([0-9a-f]{32})", path)
        if m_job:
            jid = m_job.group(1)
            with JOBS_LOCK:
                job = JOBS.get(jid)
            if not job:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Job not found or expired."})
                return
            self._send_json(HTTPStatus.OK, job.to_dict())
            return

        m_file = re.fullmatch(r"/api/jobs/([0-9a-f]{32})/file", path)
        if m_file:
            jid = m_file.group(1)
            with JOBS_LOCK:
                job = JOBS.get(jid)
            if not job or job.status != "ready" or not job.file_path or not job.file_path.exists():
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "File is not ready or has expired."})
                return
            self._stream_download_file(job)
            return

        self._serve_static(path)

    def do_POST(self) -> None:
        path = urllib.parse.urlsplit(self.path).path

        if path == "/api/info":
            try:
                body = self._read_json()
                url = validate_public_url(body.get("url", ""))
                info = extract_media_info(url)
                self._send_json(HTTPStatus.OK, info)
            except BadRequestError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            except DownloadError as exc:
                self._send_json(HTTPStatus.BAD_GATEWAY, {"error": human_safe_error(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": human_safe_error(exc)})
            return

        if path == "/api/download":
            try:
                body = self._read_json()
                params = self._validate_download_params(body)
                jid = uuid.uuid4().hex
                workdir = TMP_ROOT / jid
                workdir.mkdir(parents=True, exist_ok=True)
                job = Job(id=jid, url=params["url"], workdir=workdir)
                with JOBS_LOCK:
                    JOBS[jid] = job
                thread = threading.Thread(
                    target=run_download_job,
                    args=(job, params),
                    daemon=True,
                )
                thread.start()
                self._send_json(HTTPStatus.ACCEPTED, {"jobId": jid, "status": job.status})
            except BadRequestError as exc:
                self._send_json(HTTPStatus.BAD_REQUEST, {"error": str(exc)})
            except Exception as exc:
                self._send_json(HTTPStatus.INTERNAL_SERVER_ERROR, {"error": human_safe_error(exc)})
            return

        m_cancel = re.fullmatch(r"/api/jobs/([0-9a-f]{32})/cancel", path)
        if m_cancel:
            jid = m_cancel.group(1)
            with JOBS_LOCK:
                job = JOBS.get(jid)
            if not job:
                self._send_json(HTTPStatus.NOT_FOUND, {"error": "Job not found."})
                return
            job.cancel_event.set()
            job.stage = "Canceling..."
            job.updated_at = time.time()
            self._send_json(HTTPStatus.OK, {"ok": True, "status": job.status})
            return

        self._send_json(HTTPStatus.NOT_FOUND, {"error": "Endpoint not found."})

    def _validate_download_params(self, body: dict[str, Any]) -> dict[str, Any]:
        url = validate_public_url(body.get("url", ""))
        mode = str(body.get("mode", "auto")).lower()
        if mode not in ALLOWED_MODES:
            raise BadRequestError("Unsupported mode.")
        quality = str(body.get("quality", "1080")).lower()
        if quality not in ALLOWED_VIDEO_QUALITIES:
            raise BadRequestError("Unsupported video quality.")
        container = str(body.get("container", "mp4")).lower()
        if container not in ALLOWED_VIDEO_CONTAINERS:
            raise BadRequestError("Unsupported container format.")
        codec = str(body.get("codec", "auto")).lower()
        if codec not in ALLOWED_VIDEO_CODECS:
            raise BadRequestError("Unsupported video codec.")
        audio_format = str(body.get("audioFormat", "mp3")).lower()
        if audio_format not in ALLOWED_AUDIO_FORMATS:
            raise BadRequestError("Unsupported audio format.")
        audio_bitrate = str(body.get("audioBitrate", "best")).lower()
        if audio_bitrate not in ALLOWED_AUDIO_BITRATES:
            raise BadRequestError("Unsupported audio bitrate.")
        filename_style = str(body.get("filenameStyle", "pretty")).lower()
        if filename_style not in ALLOWED_FILENAME_STYLES:
            raise BadRequestError("Unsupported filename style.")

        format_id_raw = body.get("formatId")
        format_id = None
        if format_id_raw:
            fid = str(format_id_raw).strip()
            if not FORMAT_ID_RE.match(fid):
                raise BadRequestError("Invalid format ID.")
            format_id = fid

        sub_raw = body.get("subtitleLang")
        subtitle_lang = None
        if sub_raw:
            sub = str(sub_raw).strip()
            if not SUB_LANG_RE.match(sub):
                raise BadRequestError("Invalid subtitle language code.")
            subtitle_lang = sub

        trim_start = parse_timestamp(body.get("trimStart"))
        trim_end = parse_timestamp(body.get("trimEnd"))
        if trim_start is not None and trim_end is not None and trim_end <= trim_start:
            raise BadRequestError("Trim end time must be greater than start time.")

        return {
            "url": url,
            "mode": mode,
            "quality": quality,
            "container": container,
            "codec": codec,
            "audioFormat": audio_format,
            "audioBitrate": audio_bitrate,
            "filenameStyle": filename_style,
            "formatId": format_id,
            "subtitleLang": subtitle_lang,
            "trimStart": trim_start,
            "trimEnd": trim_end,
        }

    def _stream_download_file(self, job: Job) -> None:
        assert job.file_path is not None
        path = job.file_path
        filename = job.filename or path.name
        ascii_fallback = filename.encode("ascii", "replace").decode("ascii").replace('"', "_")
        utf8_name = urllib.parse.quote(filename, safe="")
        ctype, _ = mimetypes.guess_type(filename)
        size = path.stat().st_size

        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(size))
        self.send_header(
            "Content-Disposition",
            f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{utf8_name}',
        )
        self.send_header("Cache-Control", "no-store")
        self._set_security_headers()
        self.end_headers()

        with path.open("rb") as fh:
            while True:
                chunk = fh.read(64 * 1024)
                if not chunk:
                    break
                try:
                    self.wfile.write(chunk)
                except (BrokenPipeError, ConnectionResetError):
                    break

    def _serve_static(self, req_path: str) -> None:
        rel = "index.html" if req_path in ("/", "") else req_path.lstrip("/")
        candidate = (PUBLIC_DIR / rel).resolve()
        if not str(candidate).startswith(str(PUBLIC_DIR) + os.sep) and candidate != PUBLIC_DIR:
            self._send_json(HTTPStatus.FORBIDDEN, {"error": "Forbidden"})
            return
        if not candidate.exists() or not candidate.is_file():
            self._send_json(HTTPStatus.NOT_FOUND, {"error": "Not found"})
            return

        ctype, _ = mimetypes.guess_type(str(candidate))
        if candidate.suffix == ".js":
            ctype = "application/javascript; charset=utf-8"
        elif candidate.suffix == ".css":
            ctype = "text/css; charset=utf-8"
        elif candidate.suffix == ".html":
            ctype = "text/html; charset=utf-8"

        data = candidate.read_bytes()
        self.send_response(HTTPStatus.OK)
        self.send_header("Content-Type", ctype or "application/octet-stream")
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self._set_security_headers()
        self.end_headers()
        self.wfile.write(data)


def main() -> None:
    host = os.environ.get("HOST", "127.0.0.1")
    port = int(os.environ.get("PORT", "8000"))

    janitor = threading.Thread(target=cleanup_loop, daemon=True)
    janitor.start()

    httpd = ThreadingHTTPServer((host, port), KlipHandler)
    print(f"Klip running at http://{host}:{port}", flush=True)
    print(f"  yt-dlp: {yt_dlp.version.__version__}", flush=True)
    print(
        f"  ffmpeg: {FFMPEG_VERSION if FFMPEG_AVAILABLE else 'not found (install for merging/audio conversion)'}",
        flush=True,
    )
    try:
        httpd.serve_forever()
    except KeyboardInterrupt:
        print("\nShutting down Klip...", flush=True)
    finally:
        httpd.server_close()


if __name__ == "__main__":
    main()
