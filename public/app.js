(() => {
  "use strict";

  const STORAGE_KEYS = {
    prefs: "klip_prefs_v1",
    history: "klip_history_v1",
  };

  const DEFAULT_PREFS = {
    theme: "system",
    mode: "auto",
    quality: "1080",
    container: "mp4",
    codec: "auto",
    audioFormat: "mp3",
    audioBitrate: "best",
    filenameStyle: "pretty",
    apiBase: "",
  };

  const state = {
    prefs: loadPrefs(),
    history: loadHistory(),
    mode: "auto",
    currentInfo: null,
    selectedFormatId: null,
    activeJobId: null,
    pollTimer: null,
    engine: { online: false, ytdlpVersion: null, ffmpegAvailable: false, ffmpegVersion: null },
    localObjectUrl: null,
  };

  state.mode = state.prefs.mode || "auto";

  const el = {
    themeToggle: document.getElementById("theme-toggle"),
    settingsOpen: document.getElementById("settings-open"),
    settingsClose: document.getElementById("settings-close"),
    settingsSave: document.getElementById("settings-save-btn"),
    settingsBackdrop: document.getElementById("settings-backdrop"),
    recheckEngine: document.getElementById("recheck-engine-btn"),
    openDefaultsBtn: document.getElementById("open-defaults-btn"),

    navDownload: document.getElementById("nav-download"),
    navLocal: document.getElementById("nav-local"),
    brandLink: document.getElementById("brand-link"),
    viewDownload: document.getElementById("view-download"),
    viewLocal: document.getElementById("view-local"),

    urlForm: document.getElementById("url-form"),
    urlInput: document.getElementById("url-input"),
    pasteBtn: document.getElementById("paste-btn"),
    clearBtn: document.getElementById("clear-btn"),
    fetchBtn: document.getElementById("fetch-btn"),
    presetLabel: document.getElementById("preset-label"),

    modeBtns: Array.from(document.querySelectorAll(".mode-btn")),
    statusBanner: document.getElementById("status-banner"),
    offlineNotice: document.getElementById("offline-notice"),

    inspector: document.getElementById("inspector"),
    mediaThumb: document.getElementById("media-thumb"),
    thumbFallback: document.getElementById("thumb-fallback"),
    mediaDuration: document.getElementById("media-duration"),
    mediaExtractor: document.getElementById("media-extractor"),
    mediaViews: document.getElementById("media-views"),
    mediaDate: document.getElementById("media-date"),
    mediaTitle: document.getElementById("media-title"),
    mediaUploader: document.getElementById("media-uploader"),
    mediaSourceLink: document.getElementById("media-source-link"),

    videoOptions: document.getElementById("video-options"),
    audioOptions: document.getElementById("audio-options"),
    optQuality: document.getElementById("opt-quality"),
    optContainer: document.getElementById("opt-container"),
    optCodec: document.getElementById("opt-codec"),
    optAudioFormat: document.getElementById("opt-audio-format"),
    optAudioBitrate: document.getElementById("opt-audio-bitrate"),
    optTrimStart: document.getElementById("opt-trim-start"),
    optTrimEnd: document.getElementById("opt-trim-end"),
    optSubtitle: document.getElementById("opt-subtitle"),
    optFilenameStyle: document.getElementById("opt-filename-style"),

    exactFormatBar: document.getElementById("exact-format-bar"),
    exactFormatLabel: document.getElementById("exact-format-label"),
    clearExactFormat: document.getElementById("clear-exact-format"),

    toggleAdvanced: document.getElementById("toggle-advanced"),
    toggleFormats: document.getElementById("toggle-formats"),
    advancedPanel: document.getElementById("advanced-panel"),
    formatsPanel: document.getElementById("formats-panel"),
    formatCount: document.getElementById("format-count"),
    formatsTbody: document.getElementById("formats-tbody"),

    engineNote: document.getElementById("engine-note"),
    downloadBtn: document.getElementById("download-btn"),
    downloadBtnLabel: document.getElementById("download-btn-label"),

    jobPanel: document.getElementById("job-panel"),
    jobStage: document.getElementById("job-stage"),
    jobFilename: document.getElementById("job-filename"),
    jobPct: document.getElementById("job-pct"),
    jobProgressBar: document.getElementById("job-progress-bar"),
    jobProgressFill: document.getElementById("job-progress-fill"),
    jobStats: document.getElementById("job-stats"),
    jobCancelBtn: document.getElementById("job-cancel-btn"),
    jobSaveLink: document.getElementById("job-save-link"),

    historySection: document.getElementById("history-section"),
    historyList: document.getElementById("history-list"),
    clearHistoryBtn: document.getElementById("clear-history-btn"),

    footerEngine: document.getElementById("footer-engine"),
    engineDot: document.getElementById("engine-dot"),
    engineStateText: document.getElementById("engine-state-text"),
    engineDetails: document.getElementById("engine-details"),

    prefQuality: document.getElementById("pref-quality"),
    prefContainer: document.getElementById("pref-container"),
    prefAudioFormat: document.getElementById("pref-audio-format"),
    prefFilename: document.getElementById("pref-filename"),
    prefApiBase: document.getElementById("pref-api-base"),
    themeSegBtns: Array.from(document.querySelectorAll(".seg-btn[data-theme]")),

    localDropzone: document.getElementById("local-dropzone"),
    localFileInput: document.getElementById("local-file-input"),
    localWorkspace: document.getElementById("local-workspace"),
    localVideo: document.getElementById("local-video"),
    localAudio: document.getElementById("local-audio"),
    waveformCanvas: document.getElementById("waveform-canvas"),
    localName: document.getElementById("local-name"),
    localSize: document.getElementById("local-size"),
    localDuration: document.getElementById("local-duration"),
    localDims: document.getElementById("local-dims"),
    snapFrameBtn: document.getElementById("snap-frame-btn"),
    localResetBtn: document.getElementById("local-reset-btn"),

    toast: document.getElementById("toast"),
  };

  /* ---------- Helpers ---------- */

  function loadPrefs() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.prefs);
      return raw ? { ...DEFAULT_PREFS, ...JSON.parse(raw) } : { ...DEFAULT_PREFS };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(STORAGE_KEYS.prefs, JSON.stringify(state.prefs));
    } catch {
      // ignore storage errors
    }
  }

  function loadHistory() {
    try {
      const raw = localStorage.getItem(STORAGE_KEYS.history);
      const list = raw ? JSON.parse(raw) : [];
      return Array.isArray(list) ? list : [];
    } catch {
      return [];
    }
  }

  function saveHistory() {
    try {
      localStorage.setItem(STORAGE_KEYS.history, JSON.stringify(state.history.slice(0, 20)));
    } catch {
      // ignore
    }
  }

  function apiUrl(path) {
    const base = (state.prefs.apiBase || "").trim().replace(/\/+$/, "");
    return `${base}${path}`;
  }

  function showToast(msg) {
    el.toast.textContent = msg;
    el.toast.classList.remove("hidden");
    clearTimeout(showToast._timer);
    showToast._timer = setTimeout(() => el.toast.classList.add("hidden"), 2600);
  }

  function showBanner(msg, isOk = false) {
    el.statusBanner.textContent = msg;
    el.statusBanner.classList.toggle("ok", isOk);
    el.statusBanner.classList.remove("hidden");
  }

  function hideBanner() {
    el.statusBanner.classList.add("hidden");
  }

  function formatDuration(sec) {
    if (!Number.isFinite(sec) || sec <= 0) return "";
    const s = Math.floor(sec);
    const h = Math.floor(s / 3600);
    const m = Math.floor((s % 3600) / 60);
    const r = s % 60;
    if (h > 0) return `${h}:${String(m).padStart(2, "0")}:${String(r).padStart(2, "0")}`;
    return `${m}:${String(r).padStart(2, "0")}`;
  }

  function formatBytes(bytes) {
    if (!bytes || bytes <= 0) return "—";
    const units = ["B", "KB", "MB", "GB"];
    let i = 0;
    let val = bytes;
    while (val >= 1024 && i < units.length - 1) {
      val /= 1024;
      i++;
    }
    return `${val.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
  }

  function formatCount(n) {
    if (!Number.isFinite(n) || n <= 0) return "";
    if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M views`;
    if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K views`;
    return `${n} views`;
  }

  function formatUploadDate(ymd) {
    if (!ymd || !/^\d{8}$/.test(ymd)) return "";
    return `${ymd.slice(0, 4)}-${ymd.slice(4, 6)}-${ymd.slice(6, 8)}`;
  }

  function isDirectMediaUrl(url) {
    try {
      const u = new URL(url);
      return /\.(mp4|webm|mov|m4v|mkv|mp3|wav|m4a|ogg|opus|flac)(\?.*)?$/i.test(u.pathname);
    } catch {
      return false;
    }
  }

  /* ---------- Theme ---------- */

  const prefersDark = window.matchMedia("(prefers-color-scheme: dark)");

  function applyTheme(theme) {
    const resolved = theme === "system" ? (prefersDark.matches ? "dark" : "light") : theme;
    document.documentElement.setAttribute("data-theme", resolved);
    el.themeSegBtns.forEach((b) => {
      b.classList.toggle("active", b.dataset.theme === theme);
    });
  }

  prefersDark.addEventListener("change", () => {
    if (state.prefs.theme === "system") applyTheme("system");
  });

  el.themeToggle.addEventListener("click", () => {
    const cur = document.documentElement.getAttribute("data-theme");
    state.prefs.theme = cur === "dark" ? "light" : "dark";
    savePrefs();
    applyTheme(state.prefs.theme);
  });

  /* ---------- Views ---------- */

  function switchView(name) {
    const isDownload = name === "download";
    el.viewDownload.classList.toggle("hidden", !isDownload);
    el.viewLocal.classList.toggle("hidden", isDownload);
    el.navDownload.classList.toggle("active", isDownload);
    el.navLocal.classList.toggle("active", !isDownload);
    el.navDownload.setAttribute("aria-pressed", String(isDownload));
    el.navLocal.setAttribute("aria-pressed", String(!isDownload));
  }

  el.navDownload.addEventListener("click", () => switchView("download"));
  el.navLocal.addEventListener("click", () => switchView("local"));
  el.brandLink.addEventListener("click", (e) => {
    e.preventDefault();
    switchView("download");
    el.urlInput.focus();
  });

  /* ---------- Mode & Presets ---------- */

  function updatePresetReadout() {
    if (state.mode === "audio") {
      const fmt = el.optAudioFormat.value.toUpperCase();
      const br = el.optAudioBitrate.value === "best" ? "VBR" : `${el.optAudioBitrate.value}k`;
      el.presetLabel.textContent = `${fmt} · ${br}`;
      el.downloadBtnLabel.textContent = `Download ${fmt}`;
    } else if (state.mode === "mute") {
      const q = el.optQuality.value === "best" ? "Best" : `${el.optQuality.value}p`;
      const c = el.optContainer.value.toUpperCase();
      el.presetLabel.textContent = `${q} · ${c} · Muted`;
      el.downloadBtnLabel.textContent = "Download muted video";
    } else {
      const q = el.optQuality.value === "best" ? "Best" : `${el.optQuality.value}p`;
      const c = el.optContainer.value.toUpperCase();
      el.presetLabel.textContent = `${q} · ${c}`;
      el.downloadBtnLabel.textContent = "Download video";
    }
  }

  function setMode(mode) {
    state.mode = mode;
    el.modeBtns.forEach((btn) => {
      const active = btn.dataset.mode === mode;
      btn.classList.toggle("active", active);
      btn.setAttribute("aria-checked", String(active));
    });
    const isAudio = mode === "audio";
    el.videoOptions.classList.toggle("hidden", isAudio);
    el.audioOptions.classList.toggle("hidden", !isAudio);
    state.selectedFormatId = null;
    el.exactFormatBar.classList.add("hidden");
    updatePresetReadout();
    syncSelectedFormatRows();
  }

  el.modeBtns.forEach((btn) => {
    btn.addEventListener("click", () => setMode(btn.dataset.mode));
  });

  [el.optQuality, el.optContainer, el.optAudioFormat, el.optAudioBitrate].forEach((sel) => {
    sel.addEventListener("change", updatePresetReadout);
  });

  /* ---------- Engine Health ---------- */

  async function checkEngine() {
    el.engineDot.className = "status-dot";
    el.engineStateText.textContent = "Checking server…";
    el.footerEngine.textContent = "Checking engine…";

    try {
      const res = await fetch(apiUrl("/api/health"), { cache: "no-store" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      state.engine = { online: true, ...data };
      el.engineDot.classList.add("ok");
      el.engineStateText.textContent = "Backend connected";
      const ffLabel = data.ffmpegAvailable ? `ffmpeg ${data.ffmpegVersion || "ok"}` : "ffmpeg missing";
      el.engineDetails.textContent = `yt-dlp ${data.ytdlpVersion} · ${ffLabel}`;
      el.footerEngine.textContent = `yt-dlp ${data.ytdlpVersion} · ${data.ffmpegAvailable ? "ffmpeg ready" : "no ffmpeg"}`;
      el.offlineNotice.classList.add("hidden");
    } catch {
      state.engine = { online: false, ytdlpVersion: null, ffmpegAvailable: false, ffmpegVersion: null };
      el.engineDot.classList.add("err");
      el.engineStateText.textContent = "Backend offline";
      el.engineDetails.textContent = "Start ./start.sh locally or set a Backend API URL above.";
      el.footerEngine.textContent = "Backend offline · Direct URL mode";
      el.offlineNotice.classList.remove("hidden");
    }
  }

  /* ---------- Input Actions ---------- */

  el.urlInput.addEventListener("input", () => {
    const hasVal = el.urlInput.value.trim().length > 0;
    el.clearBtn.classList.toggle("hidden", !hasVal);
    el.pasteBtn.classList.toggle("hidden", hasVal);
  });

  el.clearBtn.addEventListener("click", () => {
    el.urlInput.value = "";
    el.clearBtn.classList.add("hidden");
    el.pasteBtn.classList.remove("hidden");
    hideBanner();
    el.inspector.classList.add("hidden");
    state.currentInfo = null;
    state.selectedFormatId = null;
    el.urlInput.focus();
  });

  el.pasteBtn.addEventListener("click", async () => {
    try {
      const text = await navigator.clipboard.readText();
      if (text) {
        el.urlInput.value = text.trim();
        el.urlInput.dispatchEvent(new Event("input"));
        el.urlInput.focus();
      }
    } catch {
      showToast("Clipboard access blocked — press Ctrl/Cmd+V");
      el.urlInput.focus();
    }
  });

  function setFetchLoading(loading) {
    el.fetchBtn.disabled = loading;
    el.fetchBtn.querySelector(".btn-spinner").classList.toggle("hidden", !loading);
    el.fetchBtn.querySelector(".btn-arrow").classList.toggle("hidden", loading);
    el.fetchBtn.querySelector(".btn-label").textContent = loading ? "Fetching" : "Fetch";
  }

  /* ---------- Fetch Metadata ---------- */

  async function handleFetch(e) {
    if (e) e.preventDefault();
    hideBanner();
    const raw = el.urlInput.value.trim();
    if (!raw) {
      showBanner("Paste a public video, audio, or direct media URL first.");
      el.urlInput.focus();
      return;
    }

    let parsed;
    try {
      parsed = new URL(raw);
      if (!["http:", "https:"].includes(parsed.protocol)) throw new Error("protocol");
    } catch {
      showBanner("Please enter a valid http:// or https:// URL.");
      return;
    }

    if (!state.engine.online) {
      if (isDirectMediaUrl(raw)) {
        renderDirectMediaFallback(raw);
        return;
      }
      showBanner("Backend server is offline. Run ./start.sh on your machine to fetch from streaming sites, or paste a direct .mp4/.mp3 link.");
      return;
    }

    setFetchLoading(true);
    try {
      const res = await fetch(apiUrl("/api/info"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: raw }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not fetch media info.");
      renderInspector(data);
    } catch (err) {
      showBanner(err.message || "Could not analyze that URL.");
      el.inspector.classList.add("hidden");
    } finally {
      setFetchLoading(false);
    }
  }

  el.urlForm.addEventListener("submit", handleFetch);

  function renderDirectMediaFallback(url) {
    const filename = url.split("?")[0].split("/").pop() || "direct_media";
    state.currentInfo = {
      title: decodeURIComponent(filename),
      uploader: new URL(url).hostname,
      extractor: "Direct link",
      webpageUrl: url,
      thumbnail: "",
      duration: null,
      formats: [],
      subtitles: [],
      directOnly: true,
    };
    renderInspector(state.currentInfo);
  }

  function renderInspector(info) {
    state.currentInfo = info;
    state.selectedFormatId = null;
    el.exactFormatBar.classList.add("hidden");

    if (info.thumbnail) {
      el.mediaThumb.src = info.thumbnail;
      el.mediaThumb.classList.remove("hidden");
      el.thumbFallback.classList.add("hidden");
      el.mediaThumb.onerror = () => {
        el.mediaThumb.classList.add("hidden");
        el.thumbFallback.classList.remove("hidden");
      };
    } else {
      el.mediaThumb.classList.add("hidden");
      el.thumbFallback.classList.remove("hidden");
    }

    const dur = formatDuration(info.duration);
    el.mediaDuration.textContent = dur;
    el.mediaDuration.classList.toggle("hidden", !dur);

    el.mediaExtractor.textContent = info.extractor || "Web";
    el.mediaTitle.textContent = info.title || "Untitled media";
    el.mediaUploader.textContent = info.uploader || "";
    el.mediaSourceLink.href = info.webpageUrl || el.urlInput.value.trim();

    const views = formatCount(info.viewCount);
    el.mediaViews.textContent = views;
    el.mediaViews.classList.toggle("hidden", !views);

    const date = formatUploadDate(info.uploadDate);
    el.mediaDate.textContent = date;
    el.mediaDate.classList.toggle("hidden", !date);

    // Populate subtitles
    el.optSubtitle.innerHTML = '<option value="">None</option>';
    (info.subtitles || []).forEach((lang) => {
      const opt = document.createElement("option");
      opt.value = lang;
      opt.textContent = lang.toUpperCase();
      el.optSubtitle.appendChild(opt);
    });

    // Populate formats table
    const formats = info.formats || [];
    el.formatCount.textContent = String(formats.length);
    el.formatsTbody.innerHTML = "";
    formats.forEach((f) => {
      const tr = document.createElement("tr");
      tr.dataset.formatId = f.id;
      const codec = [f.vcodec, f.acodec].filter(Boolean).join(" / ") || "—";
      const br = f.abr ? `${f.abr}k` : f.tbr ? `${f.tbr}k` : "—";
      const resLabel = f.resolution + (f.fps && f.fps > 30 ? ` ${f.fps}` : "");
      [f.id, f.kind, f.ext.toUpperCase(), resLabel, codec, br, formatBytes(f.filesize)].forEach(
        (txt) => {
          const td = document.createElement("td");
          td.textContent = txt;
          tr.appendChild(td);
        }
      );
      tr.addEventListener("click", () => {
        state.selectedFormatId = f.id;
        el.exactFormatLabel.textContent = `${f.id} (${f.ext.toUpperCase()}, ${resLabel})`;
        el.exactFormatBar.classList.remove("hidden");
        syncSelectedFormatRows();
      });
      el.formatsTbody.appendChild(tr);
    });

    el.engineNote.textContent = info.directOnly
      ? "Opens direct file URL"
      : state.engine.ffmpegAvailable
        ? "ffmpeg merging & conversion enabled"
        : "Direct stream mode (install ffmpeg for MP3/4K merge)";

    updatePresetReadout();
    el.inspector.classList.remove("hidden");
  }

  function syncSelectedFormatRows() {
    el.formatsTbody.querySelectorAll("tr").forEach((tr) => {
      tr.classList.toggle("selected", tr.dataset.formatId === state.selectedFormatId);
    });
  }

  el.clearExactFormat.addEventListener("click", () => {
    state.selectedFormatId = null;
    el.exactFormatBar.classList.add("hidden");
    syncSelectedFormatRows();
  });

  function setupCollapsible(btn, panel) {
    btn.addEventListener("click", () => {
      const expanded = btn.getAttribute("aria-expanded") === "true";
      btn.setAttribute("aria-expanded", String(!expanded));
      panel.classList.toggle("hidden", expanded);
    });
  }

  setupCollapsible(el.toggleAdvanced, el.advancedPanel);
  setupCollapsible(el.toggleFormats, el.formatsPanel);

  /* ---------- Start Download ---------- */

  async function startDownload() {
    if (!state.currentInfo) return;
    hideBanner();

    if (state.currentInfo.directOnly) {
      const a = document.createElement("a");
      a.href = state.currentInfo.webpageUrl;
      a.target = "_blank";
      a.rel = "noopener noreferrer";
      a.download = state.currentInfo.title;
      document.body.appendChild(a);
      a.click();
      a.remove();
      addHistoryItem({
        title: state.currentInfo.title,
        url: state.currentInfo.webpageUrl,
        format: "Direct",
        size: null,
      });
      return;
    }

    const payload = {
      url: state.currentInfo.webpageUrl || el.urlInput.value.trim(),
      mode: state.mode,
      quality: el.optQuality.value,
      container: el.optContainer.value,
      codec: el.optCodec.value,
      audioFormat: el.optAudioFormat.value,
      audioBitrate: el.optAudioBitrate.value,
      filenameStyle: el.optFilenameStyle.value,
      formatId: state.selectedFormatId || undefined,
      subtitleLang: el.optSubtitle.value || undefined,
      trimStart: el.optTrimStart.value.trim() || undefined,
      trimEnd: el.optTrimEnd.value.trim() || undefined,
    };

    el.downloadBtn.disabled = true;
    try {
      const res = await fetch(apiUrl("/api/download"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || "Could not start download.");
      state.activeJobId = data.jobId;
      openJobPanel(state.currentInfo.title);
      pollJob(data.jobId);
    } catch (err) {
      showBanner(err.message || "Failed to start download.");
      el.downloadBtn.disabled = false;
    }
  }

  el.downloadBtn.addEventListener("click", startDownload);

  function openJobPanel(title) {
    el.jobPanel.classList.remove("hidden");
    el.jobStage.textContent = "Queued…";
    el.jobFilename.textContent = title || "";
    el.jobPct.textContent = "0%";
    el.jobProgressFill.style.width = "0%";
    el.jobProgressFill.classList.remove("done");
    el.jobProgressBar.setAttribute("aria-valuenow", "0");
    el.jobStats.textContent = "";
    el.jobCancelBtn.classList.remove("hidden");
    el.jobSaveLink.classList.add("hidden");
  }

  function pollJob(jobId) {
    clearTimeout(state.pollTimer);
    const tick = async () => {
      if (state.activeJobId !== jobId) return;
      try {
        const res = await fetch(apiUrl(`/api/jobs/${jobId}`), { cache: "no-store" });
        if (!res.ok) throw new Error("Job expired.");
        const job = await res.json();

        const pct = Math.max(0, Math.min(100, Number(job.progress) || 0));
        el.jobStage.textContent = job.stage || job.status;
        el.jobFilename.textContent = job.filename || job.title || "";
        el.jobPct.textContent = `${Math.round(pct)}%`;
        el.jobProgressFill.style.width = `${pct}%`;
        el.jobProgressBar.setAttribute("aria-valuenow", String(Math.round(pct)));

        const stats = [];
        if (job.speed) stats.push(job.speed);
        if (job.eta) stats.push(`ETA ${job.eta}`);
        if (job.fileSize) stats.push(formatBytes(job.fileSize));
        el.jobStats.textContent = stats.join(" · ");

        if (job.status === "ready") {
          el.jobProgressFill.classList.add("done");
          el.jobCancelBtn.classList.add("hidden");
          const fileUrl = apiUrl(`/api/jobs/${jobId}/file`);
          el.jobSaveLink.href = fileUrl;
          el.jobSaveLink.download = job.filename || "download";
          el.jobSaveLink.classList.remove("hidden");
          el.downloadBtn.disabled = false;

          // Trigger browser download automatically
          const a = document.createElement("a");
          a.href = fileUrl;
          a.download = job.filename || "download";
          document.body.appendChild(a);
          a.click();
          a.remove();

          addHistoryItem({
            title: job.title || job.filename || "Media",
            url: state.currentInfo?.webpageUrl || el.urlInput.value.trim(),
            format: (job.filename || "").split(".").pop()?.toUpperCase() || state.mode.toUpperCase(),
            size: job.fileSize,
          });
          showToast("Download ready");
          return;
        }

        if (job.status === "error" || job.status === "canceled") {
          el.jobCancelBtn.classList.add("hidden");
          el.downloadBtn.disabled = false;
          if (job.status === "error") {
            showBanner(job.error || "Download failed.");
          } else {
            showToast("Download canceled");
          }
          return;
        }

        state.pollTimer = setTimeout(tick, 700);
      } catch (err) {
        el.jobCancelBtn.classList.add("hidden");
        el.downloadBtn.disabled = false;
        showBanner(err.message || "Lost connection while tracking download.");
      }
    };
    tick();
  }

  el.jobCancelBtn.addEventListener("click", async () => {
    if (!state.activeJobId) return;
    try {
      await fetch(apiUrl(`/api/jobs/${state.activeJobId}/cancel`), { method: "POST" });
    } catch {
      // ignore
    }
  });

  /* ---------- History ---------- */

  function addHistoryItem(item) {
    state.history.unshift({ ...item, ts: Date.now() });
    state.history = state.history.slice(0, 20);
    saveHistory();
    renderHistory();
  }

  function renderHistory() {
    el.historySection.classList.toggle("hidden", state.history.length === 0);
    el.historyList.innerHTML = "";
    state.history.forEach((item) => {
      const li = document.createElement("li");
      li.className = "history-item";

      const info = document.createElement("div");
      info.className = "history-info";

      const title = document.createElement("div");
      title.className = "history-title";
      title.textContent = item.title;

      const meta = document.createElement("div");
      meta.className = "history-meta";
      const fmtSpan = document.createElement("span");
      fmtSpan.textContent = item.format || "MEDIA";
      meta.appendChild(fmtSpan);
      if (item.size) {
        const sizeSpan = document.createElement("span");
        sizeSpan.textContent = formatBytes(item.size);
        meta.appendChild(sizeSpan);
      }
      const timeSpan = document.createElement("span");
      timeSpan.textContent = new Date(item.ts).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
      meta.appendChild(timeSpan);

      info.append(title, meta);

      const reuse = document.createElement("button");
      reuse.type = "button";
      reuse.className = "link-btn";
      reuse.textContent = "Load";
      reuse.addEventListener("click", () => {
        el.urlInput.value = item.url;
        el.urlInput.dispatchEvent(new Event("input"));
        switchView("download");
        handleFetch();
      });

      li.append(info, reuse);
      el.historyList.appendChild(li);
    });
  }

  el.clearHistoryBtn.addEventListener("click", () => {
    state.history = [];
    saveHistory();
    renderHistory();
    showToast("History cleared");
  });

  /* ---------- Settings Drawer ---------- */

  function openSettings() {
    el.prefQuality.value = state.prefs.quality;
    el.prefContainer.value = state.prefs.container;
    el.prefAudioFormat.value = state.prefs.audioFormat;
    el.prefFilename.value = state.prefs.filenameStyle;
    el.prefApiBase.value = state.prefs.apiBase || "";
    applyTheme(state.prefs.theme);
    el.settingsBackdrop.classList.remove("hidden");
    el.settingsBackdrop.setAttribute("aria-hidden", "false");
  }

  function closeSettings() {
    el.settingsBackdrop.classList.add("hidden");
    el.settingsBackdrop.setAttribute("aria-hidden", "true");
  }

  function applySettingsFromDrawer() {
    state.prefs.quality = el.prefQuality.value;
    state.prefs.container = el.prefContainer.value;
    state.prefs.audioFormat = el.prefAudioFormat.value;
    state.prefs.filenameStyle = el.prefFilename.value;
    state.prefs.apiBase = el.prefApiBase.value.trim();
    savePrefs();

    el.optQuality.value = state.prefs.quality;
    el.optContainer.value = state.prefs.container;
    el.optAudioFormat.value = state.prefs.audioFormat;
    el.optFilenameStyle.value = state.prefs.filenameStyle;
    updatePresetReadout();
    closeSettings();
    checkEngine();
  }

  el.settingsOpen.addEventListener("click", openSettings);
  el.openDefaultsBtn.addEventListener("click", openSettings);
  el.settingsClose.addEventListener("click", closeSettings);
  el.settingsSave.addEventListener("click", applySettingsFromDrawer);
  el.recheckEngine.addEventListener("click", () => {
    state.prefs.apiBase = el.prefApiBase.value.trim();
    savePrefs();
    checkEngine();
  });

  el.settingsBackdrop.addEventListener("click", (e) => {
    if (e.target === el.settingsBackdrop) closeSettings();
  });

  el.themeSegBtns.forEach((btn) => {
    btn.addEventListener("click", () => {
      state.prefs.theme = btn.dataset.theme;
      savePrefs();
      applyTheme(state.prefs.theme);
    });
  });

  /* ---------- Local Tool ---------- */

  function resetLocalTool() {
    if (state.localObjectUrl) {
      URL.revokeObjectURL(state.localObjectUrl);
      state.localObjectUrl = null;
    }
    el.localVideo.pause();
    el.localVideo.removeAttribute("src");
    el.localAudio.pause();
    el.localAudio.removeAttribute("src");
    el.localVideo.classList.add("hidden");
    el.localAudio.classList.add("hidden");
    el.waveformCanvas.classList.add("hidden");
    el.localWorkspace.classList.add("hidden");
    el.localDropzone.classList.remove("hidden");
    el.localFileInput.value = "";
  }

  async function drawWaveform(file) {
    try {
      const ctxAudio = new (window.AudioContext || window.webkitAudioContext)();
      const buf = await file.arrayBuffer();
      const decoded = await ctxAudio.decodeAudioData(buf);
      const data = decoded.getChannelData(0);
      const canvas = el.waveformCanvas;
      const ctx = canvas.getContext("2d");
      const w = canvas.width;
      const h = canvas.height;
      ctx.clearRect(0, 0, w, h);

      const style = getComputedStyle(document.documentElement);
      ctx.fillStyle = style.getPropertyValue("--accent").trim() || "#de4516";

      const step = Math.ceil(data.length / w);
      const mid = h / 2;
      for (let i = 0; i < w; i += 3) {
        let min = 1;
        let max = -1;
        for (let j = 0; j < step; j++) {
          const val = data[i * step + j];
          if (val !== undefined) {
            if (val < min) min = val;
            if (val > max) max = val;
          }
        }
        const barH = Math.max(2, (max - min) * mid * 0.9);
        ctx.fillRect(i, mid - barH / 2, 2, barH);
      }
      canvas.classList.remove("hidden");
      ctxAudio.close();
    } catch {
      el.waveformCanvas.classList.add("hidden");
    }
  }

  function handleLocalFile(file) {
    if (!file) return;
    resetLocalTool();
    const isVideo = file.type.startsWith("video/");
    const isAudio = file.type.startsWith("audio/");
    if (!isVideo && !isAudio) {
      showToast("Please pick a video or audio file");
      return;
    }

    state.localObjectUrl = URL.createObjectURL(file);
    el.localDropzone.classList.add("hidden");
    el.localWorkspace.classList.remove("hidden");
    el.localName.textContent = file.name;
    el.localSize.textContent = formatBytes(file.size);
    el.localDuration.textContent = "—";
    el.localDims.textContent = isAudio ? "Audio only" : "Loading…";
    el.snapFrameBtn.classList.toggle("hidden", !isVideo);

    if (isVideo) {
      el.localVideo.src = state.localObjectUrl;
      el.localVideo.classList.remove("hidden");
      el.localVideo.onloadedmetadata = () => {
        el.localDuration.textContent = formatDuration(el.localVideo.duration) || "—";
        el.localDims.textContent = `${el.localVideo.videoWidth} × ${el.localVideo.videoHeight}`;
      };
    } else {
      el.localAudio.src = state.localObjectUrl;
      el.localAudio.classList.remove("hidden");
      el.localAudio.onloadedmetadata = () => {
        el.localDuration.textContent = formatDuration(el.localAudio.duration) || "—";
      };
      drawWaveform(file);
    }
  }

  el.localDropzone.addEventListener("click", () => el.localFileInput.click());
  el.localDropzone.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") {
      e.preventDefault();
      el.localFileInput.click();
    }
  });
  el.localFileInput.addEventListener("change", (e) => {
    handleLocalFile(e.target.files?.[0]);
  });
  ["dragenter", "dragover"].forEach((ev) => {
    el.localDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      el.localDropzone.classList.add("dragover");
    });
  });
  ["dragleave", "drop"].forEach((ev) => {
    el.localDropzone.addEventListener(ev, (e) => {
      e.preventDefault();
      el.localDropzone.classList.remove("dragover");
    });
  });
  el.localDropzone.addEventListener("drop", (e) => {
    handleLocalFile(e.dataTransfer?.files?.[0]);
  });

  el.localResetBtn.addEventListener("click", resetLocalTool);

  el.snapFrameBtn.addEventListener("click", () => {
    const v = el.localVideo;
    if (!v.videoWidth || !v.videoHeight) return;
    const canvas = document.createElement("canvas");
    canvas.width = v.videoWidth;
    canvas.height = v.videoHeight;
    canvas.getContext("2d").drawImage(v, 0, 0, canvas.width, canvas.height);
    canvas.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      const base = (el.localName.textContent || "frame").replace(/\.[^.]+$/, "");
      a.href = url;
      a.download = `${base}_${Math.floor(v.currentTime)}s.png`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showToast("Frame snapshot exported");
    }, "image/png");
  });

  /* ---------- Keyboard Shortcuts ---------- */

  document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
      e.preventDefault();
      switchView("download");
      el.urlInput.focus();
      el.urlInput.select();
    } else if (e.key === "Escape" && !el.settingsBackdrop.classList.contains("hidden")) {
      closeSettings();
    }
  });

  /* ---------- Init ---------- */

  el.optQuality.value = state.prefs.quality;
  el.optContainer.value = state.prefs.container;
  el.optAudioFormat.value = state.prefs.audioFormat;
  el.optFilenameStyle.value = state.prefs.filenameStyle;

  applyTheme(state.prefs.theme);
  setMode(state.mode);
  renderHistory();
  checkEngine();
})();
