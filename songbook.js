/* Carol Songbook Module:
 * - Add Song panel on TOP + Full-Width Lyrics
 * - madely.us Lyrics + Karaoke Track detection (direct MP3/M4A OR YouTube URL)
 * - Strict Audio-Only inline Karaoke bar (ZERO visible video player/thumbnail):
 *     * Direct MP3/M4A/OGG/WAV -> HTML5 Audio
 *     * YouTube URL (youtube.com / youtu.be) -> Hidden off-screen YT.Player audio-only host
 * - Conditionally shown ONLY when a song has a valid audio/YouTube karaoke URL
 * - Auto-pauses on song switch or modal close
 */

window.CarolSongbook = (function () {
  const FONT_SCALE_KEY = "carol_sb_font_scale";
  const SB_THEME_KEY = "carol_sb_theme";
  const DEFAULT_FONT_SCALE = 1.10;
  const MIN_FONT_SCALE = 0.85;
  const MAX_FONT_SCALE = 1.75;

  function loadSavedSbTheme() {
    try {
      const v = localStorage.getItem(SB_THEME_KEY);
      if (v === "light" || v === "dark") return v;
    } catch (e) {}
    return ""; // "" = follow main app theme until user picks a dedicated Songbook mode
  }

  function loadSavedFontScale() {
    try {
      const saved = parseFloat(localStorage.getItem(FONT_SCALE_KEY));
      if (Number.isFinite(saved) && saved >= MIN_FONT_SCALE && saved <= MAX_FONT_SCALE) {
        return Math.round(saved * 100) / 100;
      }
    } catch (e) {}
    return DEFAULT_FONT_SCALE;
  }

  let activeIdx = 0;
  let fontScale = loadSavedFontScale();
  let sbThemePref = loadSavedSbTheme();
  let searchQuery = "";
  let searchColorFilter = "";
  let searchOpen = false;
  let manglishViewMode = false;
  let lastSongsList = [];
  let lastIsAdmin = false;

  const VALID_SONG_COLORS = ["emerald", "sky", "gold", "rose", "purple"];
  const SONG_COLOR_LABELS = {
    emerald: "Emerald",
    sky: "Sky",
    gold: "Gold",
    rose: "Rose",
    purple: "Purple"
  };

  function getSongColor(song) {
    if (!song) return "";
    if (song.color && VALID_SONG_COLORS.includes(song.color)) return song.color;
    const m = String(song.lang || "").match(/\|color:(emerald|sky|gold|rose|purple)\b/i);
    return m ? m[1].toLowerCase() : "";
  }

  // HTML5 Audio state
  let audioEl = null;

  // Hidden YouTube Audio-Only state
  let mode = "none"; // "html5" | "youtube" | "none"
  let currentYtId = "";
  let currentSongTitle = "Carol Karaoke";
  let ytPlayer = null;
  let ytReady = false;
  let ytApiLoading = false;
  let ytPendingPlay = false;
  let ytPollId = null;
  const SPEED_STEPS = [1, 1.25, 1.5];
  let playbackSpeed = 1;

  // Immersive Full-Screen Mobile Reading State (Overlay-Chrome + Constant-Height Scroller)
  let isImmersive = false;
  let lastScrollTop = 0;
  let scrollAnchorTop = 0;
  let scrollDir = 0; // 1 = reading down (swiping up), -1 = scrolling back up (swiping down)
  let lastToggleAtMs = 0;
  let touchStartY = 0;
  let touchStartX = 0;
  let touchStartTime = 0;
  let touchMoved = false;
  let isTouching = false;
  let scrollBound = false;
  let chromeObserver = null;

  const COOLDOWN_MS = 380;
  const ENTER_MIN_TOP = 48;
  const ENTER_DELTA_DOWN = 24;
  const EXIT_DELTA_UP = 36;
  const BOTTOM_BOUNCE_GUARD = 60;
  const MIN_OVERFLOW_PX = 64;

  function isMobileImmersiveViewport() {
    if (window.innerWidth <= 900) return true;
    try {
      return window.matchMedia && window.matchMedia("(pointer: coarse)").matches;
    } catch (e) {
      return false;
    }
  }

  function syncChromeLayout() {
    const modal = document.getElementById("songbook-modal");
    const sheet = modal ? modal.querySelector(".sb-sheet") : null;
    const chrome = document.getElementById("songbook-chrome");
    const addPanel = document.getElementById("add-song-panel");
    const pendingPanel = document.getElementById("songbook-pending-panel");
    if (!modal || !sheet || !chrome) return;

    const addOpen = !!(addPanel && addPanel.classList.contains("open"));
    const pendingOpen = !!(pendingPanel && pendingPanel.style.display !== "none");
    const needsChromeScroll = addOpen || pendingOpen;

    modal.classList.toggle("sb-chrome-scroll", needsChromeScroll);
    if (needsChromeScroll) {
      exitImmersive(false);
      return;
    }

    // Measure overlay chrome height so lyrics start cleanly right beneath chrome with 0px shift on hide
    const h = Math.max(120, Math.ceil(chrome.offsetHeight || 0));
    sheet.style.setProperty("--sb-chrome-h", `${h}px`);
  }

  function canAutoImmersive() {
    const modal = document.getElementById("songbook-modal");
    const box = document.getElementById("song-lyrics-box");
    if (!modal || !box || !modal.classList.contains("open")) return false;
    if (!isMobileImmersiveViewport()) return false;
    if (modal.classList.contains("sb-chrome-scroll")) return false;
    if (searchOpen) return false;
    return box.scrollHeight - box.clientHeight >= MIN_OVERFLOW_PX;
  }

  function enterImmersive() {
    if (isImmersive) return;
    const modal = document.getElementById("songbook-modal");
    if (!modal) return;
    isImmersive = true;
    lastToggleAtMs = Date.now();
    modal.classList.add("sb-immersive");
  }

  function updateReadingProgress() {
    const box = document.getElementById("song-lyrics-box");
    const bar = document.getElementById("sb-read-progress");
    const fill = document.getElementById("sb-read-progress-fill");
    if (!box || !bar || !fill) return;
    const maxScroll = Math.max(0, box.scrollHeight - box.clientHeight);
    if (maxScroll <= 16) {
      bar.style.opacity = "0";
      fill.style.transform = "scaleX(0)";
      return;
    }
    const ratio = Math.min(1, Math.max(0, box.scrollTop / maxScroll));
    bar.style.opacity = "1";
    fill.style.transform = `scaleX(${ratio.toFixed(4)})`;
  }

  function exitImmersive(resetScroll = false) {
    const modal = document.getElementById("songbook-modal");
    const box = document.getElementById("song-lyrics-box");
    if (isImmersive) {
      isImmersive = false;
      lastToggleAtMs = Date.now();
    }
    if (modal) modal.classList.remove("sb-immersive");
    if (resetScroll && box) {
      box.scrollTop = 0;
      lastScrollTop = 0;
      scrollAnchorTop = 0;
      scrollDir = 0;
    }
    updateReadingProgress();
  }

  function bindImmersiveListenersOnce() {
    if (scrollBound) return;
    const box = document.getElementById("song-lyrics-box");
    const chrome = document.getElementById("songbook-chrome");
    if (!box) return;
    scrollBound = true;

    box.addEventListener(
      "scroll",
      () => {
        updateReadingProgress();
        const st = Math.max(0, box.scrollTop);
        const diff = st - lastScrollTop;
        const now = Date.now();

        if (diff > 1) {
          if (scrollDir !== 1) {
            scrollDir = 1;
            scrollAnchorTop = lastScrollTop;
          }
        } else if (diff < -1) {
          if (scrollDir !== -1) {
            scrollDir = -1;
            scrollAnchorTop = lastScrollTop;
          }
        }
        lastScrollTop = st;

        if (now - lastToggleAtMs < COOLDOWN_MS) return;

        if (!isImmersive) {
          if (canAutoImmersive() && st >= ENTER_MIN_TOP && st - scrollAnchorTop >= ENTER_DELTA_DOWN) {
            enterImmersive();
            scrollAnchorTop = st;
          }
        } else {
          // Guard against iOS Safari rubber-band rebound at the bottom of a long song
          const nearBottomBounce =
            st + box.clientHeight >= box.scrollHeight - BOTTOM_BOUNCE_GUARD && !isTouching;
          if (!nearBottomBounce && (st <= 10 || scrollAnchorTop - st >= EXIT_DELTA_UP)) {
            exitImmersive(false);
            scrollAnchorTop = st;
          }
        }
      },
      { passive: true }
    );

    box.addEventListener(
      "touchstart",
      (ev) => {
        if (!ev.touches || ev.touches.length !== 1) return;
        touchStartX = ev.touches[0].clientX;
        touchStartY = ev.touches[0].clientY;
        touchStartTime = Date.now();
        touchMoved = false;
        isTouching = true;
      },
      { passive: true }
    );

    box.addEventListener(
      "touchmove",
      (ev) => {
        if (!ev.touches || ev.touches.length !== 1) return;
        const dx = ev.touches[0].clientX - touchStartX;
        const dy = ev.touches[0].clientY - touchStartY;
        if (Math.abs(dx) >= 8 || Math.abs(dy) >= 8) {
          touchMoved = true;
        }
        // Pull-down gesture while already near top reveals controls cleanly
        if (
          isImmersive &&
          box.scrollTop <= 4 &&
          dy >= 36 &&
          Math.abs(dy) > Math.abs(dx) &&
          Date.now() - lastToggleAtMs >= COOLDOWN_MS
        ) {
          exitImmersive(false);
        }
      },
      { passive: true }
    );

    box.addEventListener(
      "touchend",
      (ev) => {
        isTouching = false;
        if (!isImmersive || touchMoved) return;
        if (ev.target && ev.target.closest && ev.target.closest("button, a")) return;
        if (Date.now() - touchStartTime >= 300) return;
        const sel = window.getSelection ? window.getSelection().toString() : "";
        if (sel && sel.trim().length > 0) return;
        exitImmersive(false);
      },
      { passive: true }
    );

    box.addEventListener(
      "touchcancel",
      () => {
        isTouching = false;
      },
      { passive: true }
    );

    if (chrome && typeof ResizeObserver !== "undefined" && !chromeObserver) {
      chromeObserver = new ResizeObserver(() => {
        const modal = document.getElementById("songbook-modal");
        if (modal && modal.classList.contains("open") && !modal.classList.contains("sb-chrome-scroll")) {
          syncChromeLayout();
        }
      });
      chromeObserver.observe(chrome);
    }

    window.addEventListener("resize", () => {
      const modal = document.getElementById("songbook-modal");
      if (!modal || !modal.classList.contains("open")) return;
      if (!isMobileImmersiveViewport() && isImmersive) {
        exitImmersive(false);
      }
      syncChromeLayout();
    });
  }

  function getEffectiveSbTheme() {
    if (sbThemePref === "light" || sbThemePref === "dark") return sbThemePref;
    return document.documentElement && document.documentElement.classList && document.documentElement.classList.contains("light-theme")
      ? "light"
      : "dark";
  }

  function applySongbookTheme() {
    const modal = document.getElementById("songbook-modal");
    const btn = document.getElementById("btn-sb-theme");
    const eff = getEffectiveSbTheme();
    if (modal) {
      modal.classList.toggle("sb-theme-light", eff === "light");
      modal.classList.toggle("sb-theme-dark", eff === "dark");
    }
    if (btn) {
      btn.textContent = eff === "light" ? "🌙" : "☀️";
      const lbl = eff === "light" ? "Switch Songbook to Night Reader" : "Switch Songbook to Warm Paper Light";
      btn.title = lbl;
      btn.setAttribute("aria-label", lbl);
    }
  }

  function toggleTheme() {
    const next = getEffectiveSbTheme() === "light" ? "dark" : "light";
    sbThemePref = next;
    try {
      localStorage.setItem(SB_THEME_KEY, next);
    } catch (e) {}
    applySongbookTheme();
    if (window.showToast) {
      window.showToast(next === "light" ? "☀️ Songbook: Warm Paper Light" : "🌙 Songbook: Night Reader");
    }
  }

  function onModalOpen() {
    applySongbookTheme();
    bindImmersiveListenersOnce();
    exitImmersive(true);
    requestAnimationFrame(() => {
      syncChromeLayout();
    });
  }

  function applyPlaybackSpeed() {
    if (audioEl) {
      try { audioEl.playbackRate = playbackSpeed; } catch (e) {}
    }
    if (ytPlayer && ytReady && typeof ytPlayer.setPlaybackRate === "function") {
      try { ytPlayer.setPlaybackRate(playbackSpeed); } catch (e) {}
    }
    const btn = document.getElementById("karaoke-speed-btn");
    if (btn) {
      btn.textContent = `${playbackSpeed}x`;
      btn.classList.toggle("speed-fast", playbackSpeed > 1);
    }
  }

  function cycleSpeed() {
    const idx = SPEED_STEPS.indexOf(playbackSpeed);
    playbackSpeed = SPEED_STEPS[(idx + 1) % SPEED_STEPS.length];
    applyPlaybackSpeed();
    window.showToast && window.showToast(`Karaoke speed: ${playbackSpeed}x`);
  }

  function updateMediaSession(isPlaying) {
    if (!("mediaSession" in navigator)) return;
    try {
      navigator.mediaSession.metadata = new MediaMetadata({
        title: currentSongTitle || "Christmas Carol Karaoke",
        artist: "St. Mary's Syro Malabar Catholic Church",
        album: "Christmas Carol Songbook",
        artwork: [
          { src: "./icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "./icons/icon-512.png", sizes: "512x512", type: "image/png" }
        ]
      });
      navigator.mediaSession.playbackState = isPlaying ? "playing" : "paused";
      navigator.mediaSession.setActionHandler("play", () => {
        if (mode === "html5" && audioEl) audioEl.play().catch(() => {});
        else if (mode === "youtube" && ytPlayer && ytReady) ytPlayer.playVideo();
      });
      navigator.mediaSession.setActionHandler("pause", () => {
        if (mode === "html5" && audioEl) audioEl.pause();
        else if (mode === "youtube" && ytPlayer && ytReady) ytPlayer.pauseVideo();
      });
      navigator.mediaSession.setActionHandler("seekto", (details) => {
        if (details && typeof details.seekTime === "number") seekTo(details.seekTime);
      });
      navigator.mediaSession.setActionHandler("seekbackward", (details) => {
        skipBy(-(details && details.seekOffset ? details.seekOffset : 10));
      });
      navigator.mediaSession.setActionHandler("seekforward", (details) => {
        skipBy(details && details.seekOffset ? details.seekOffset : 10);
      });
    } catch (e) {}
  }

  function extractYouTubeId(url) {
    if (!url || typeof url !== "string") return "";
    const patterns = [
      /(?:youtube\.com\/watch\?(?:.*&)?v=|youtu\.be\/|youtube\.com\/embed\/|youtube\.com\/shorts\/|music\.youtube\.com\/watch\?(?:.*&)?v=)([A-Za-z0-9_-]{11})/i
    ];
    for (const p of patterns) {
      const m = url.match(p);
      if (m && m[1]) return m[1];
    }
    return "";
  }

  function ensureHiddenYtHost() {
    let host = document.getElementById("carol-yt-audio-host");
    if (!host) {
      host = document.createElement("div");
      host.id = "carol-yt-audio-host";
      host.setAttribute("aria-hidden", "true");
      host.style.cssText =
        "position:fixed;left:-9999px;top:-9999px;width:1px;height:1px;opacity:0;pointer-events:none;overflow:hidden;";
      const inner = document.createElement("div");
      inner.id = "carol-yt-player-slot";
      host.appendChild(inner);
      document.body.appendChild(host);
    }
    return host;
  }

  function loadYouTubeApiIfNeeded(videoId) {
    ensureHiddenYtHost();
    if (window.YT && window.YT.Player) {
      initOrCueYtPlayer(videoId);
      return;
    }
    if (!ytApiLoading) {
      ytApiLoading = true;
      const prevCb = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = function () {
        if (typeof prevCb === "function") prevCb();
        if (currentYtId) initOrCueYtPlayer(currentYtId);
      };
      const tag = document.createElement("script");
      tag.src = "https://www.youtube.com/iframe_api";
      tag.async = true;
      document.head.appendChild(tag);
    }
  }

  function initOrCueYtPlayer(videoId) {
    if (!videoId || !(window.YT && window.YT.Player)) return;
    if (ytPlayer && ytReady) {
      try {
        ytPlayer.cueVideoById(videoId);
        applyPlaybackSpeed();
        if (ytPendingPlay) {
          ytPendingPlay = false;
          ytPlayer.playVideo();
        }
      } catch (e) {}
      syncAudioUI();
      return;
    }
    if (ytPlayer) return;

    ytPlayer = new window.YT.Player("carol-yt-player-slot", {
      width: "1",
      height: "1",
      videoId,
      playerVars: {
        autoplay: 0,
        controls: 0,
        rel: 0,
        playsinline: 1,
        modestbranding: 1,
        origin: window.location.origin
      },
      events: {
        onReady: () => {
          ytReady = true;
          applyPlaybackSpeed();
          if (ytPendingPlay) {
            ytPendingPlay = false;
            try { ytPlayer.playVideo(); } catch (e) {}
          }
          syncAudioUI();
        },
        onStateChange: (ev) => {
          if (ev.data === window.YT.PlayerState.PLAYING) {
            startYtPoll();
          } else {
            stopYtPoll();
          }
          syncAudioUI();
        },
        onError: () => {
          stopYtPoll();
          window.showToast && window.showToast("This YouTube track blocks embedded audio playback");
          syncAudioUI();
        }
      }
    });
  }

  function startYtPoll() {
    stopYtPoll();
    ytPollId = setInterval(syncAudioUI, 500);
  }
  function stopYtPoll() {
    if (ytPollId) {
      clearInterval(ytPollId);
      ytPollId = null;
    }
  }

  function ensureHtml5Audio() {
    if (!audioEl) {
      audioEl = new Audio();
      audioEl.preload = "metadata";
      audioEl.playsInline = true;
      try { audioEl.setAttribute("playsinline", ""); } catch (e) {}
      audioEl.addEventListener("timeupdate", syncAudioUI);
      audioEl.addEventListener("loadedmetadata", syncAudioUI);
      audioEl.addEventListener("ended", syncAudioUI);
      audioEl.addEventListener("error", () => {
        if (mode === "html5") {
          const bar = document.getElementById("karaoke-player-bar");
          if (bar) bar.style.display = "none";
        }
      });
    }
    return audioEl;
  }

  function stopAudio() {
    ytPendingPlay = false;
    stopYtPoll();
    if (audioEl) {
      try {
        audioEl.pause();
        audioEl.currentTime = 0;
      } catch (e) {}
    }
    if (ytPlayer && ytReady) {
      try {
        ytPlayer.pauseVideo();
      } catch (e) {}
    }
    syncAudioUI();
  }

  function fmtSec(sec) {
    if (!Number.isFinite(sec) || sec < 0) return "0:00";
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${String(s).padStart(2, "0")}`;
  }

  function syncAudioUI() {
    const playBtn = document.getElementById("karaoke-play-btn");
    const range = document.getElementById("karaoke-scrubber");
    const timeEl = document.getElementById("karaoke-time");
    if (!playBtn || !range || !timeEl) return;

    if (mode === "youtube") {
      let playing = false;
      let dur = 0;
      let cur = 0;
      if (ytPlayer && ytReady) {
        try {
          const st = ytPlayer.getPlayerState();
          playing = st === window.YT.PlayerState.PLAYING || st === window.YT.PlayerState.BUFFERING;
          dur = Number(ytPlayer.getDuration()) || 0;
          cur = Number(ytPlayer.getCurrentTime()) || 0;
        } catch (e) {}
      }
      playBtn.textContent = playing ? "⏸ Pause" : "▶ Play";
      range.max = dur ? String(Math.floor(dur)) : "100";
      range.value = dur ? String(Math.floor(cur)) : "0";
      timeEl.textContent = `${fmtSec(cur)} / ${fmtSec(dur)}`;
      updateMediaSession(playing);
      return;
    }

    if (mode === "html5" && audioEl) {
      const playing = !audioEl.paused;
      playBtn.textContent = playing ? "⏸ Pause" : "▶ Play";
      const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
      const cur = Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0;
      range.max = dur ? String(Math.floor(dur)) : "100";
      range.value = dur ? String(Math.floor(cur)) : "0";
      timeEl.textContent = `${fmtSec(cur)} / ${fmtSec(dur)}`;
      updateMediaSession(playing);
    }
  }

  function togglePlay() {
    if (mode === "youtube") {
      if (!currentYtId) return;
      if (!ytPlayer || !ytReady) {
        ytPendingPlay = true;
        loadYouTubeApiIfNeeded(currentYtId);
        window.showToast && window.showToast("Loading karaoke audio...");
        return;
      }
      try {
        const st = ytPlayer.getPlayerState();
        if (st === window.YT.PlayerState.PLAYING) {
          ytPlayer.pauseVideo();
        } else {
          ytPlayer.playVideo();
        }
      } catch (e) {}
      syncAudioUI();
      return;
    }

    if (mode === "html5") {
      const a = ensureHtml5Audio();
      if (!a.src) return;
      if (a.paused) {
        applyPlaybackSpeed();
        a.play().catch(() => {
          window.showToast && window.showToast("Could not play karaoke track");
        });
      } else {
        a.pause();
      }
      syncAudioUI();
    }
  }

  function seekTo(val) {
    const targetSec = Math.max(0, Number(val) || 0);
    if (mode === "youtube" && ytPlayer && ytReady) {
      try {
        ytPlayer.seekTo(targetSec, true);
        syncAudioUI();
      } catch (e) {}
      return;
    }
    if (mode === "html5" && audioEl && Number.isFinite(audioEl.duration) && audioEl.duration > 0) {
      audioEl.currentTime = Math.min(audioEl.duration, targetSec);
      syncAudioUI();
    }
  }

  function skipBy(deltaSec) {
    const delta = Number(deltaSec) || 0;
    if (!delta) return;
    if (mode === "youtube" && ytPlayer && ytReady) {
      try {
        const cur = Number(ytPlayer.getCurrentTime()) || 0;
        const dur = Number(ytPlayer.getDuration()) || 0;
        const next = dur > 0 ? Math.min(dur, Math.max(0, cur + delta)) : Math.max(0, cur + delta);
        ytPlayer.seekTo(next, true);
        syncAudioUI();
      } catch (e) {}
      return;
    }
    if (mode === "html5" && audioEl) {
      const cur = Number.isFinite(audioEl.currentTime) ? audioEl.currentTime : 0;
      const dur = Number.isFinite(audioEl.duration) && audioEl.duration > 0 ? audioEl.duration : 0;
      audioEl.currentTime = dur > 0 ? Math.min(dur, Math.max(0, cur + delta)) : Math.max(0, cur + delta);
      syncAudioUI();
    }
  }

  function cleanLyrics(raw) {
    return String(raw || "")
      .replace(/\[\s*[FMA]\s*\]\s*/gi, "")
      .split(/\r?\n/)
      .map((line) => {
        let cleaned = line.replace(/[ \t]+$/g, "").replace(/^[ \t]+(?=\S)/g, "");
        // Heal broken Malayalam combining marks across ALL wards (prevents dotted-circle ◌):
        // 1. Musical elongation dots/dashes inside a syllable: "ക ...... ാത്തിരുന്നു" -> "കാ......ത്തിരുന്നു"
        // 2. Stray spaces / NBSP / zero-width spaces before vowel/virama/anusvara marks: "ക ാതോരം" -> "കാതോരം"
        // 3. Duplicate identical combining marks: "കാാ" -> "കാ"
        // 4. Normalize NFC so decomposed െ+ാ -> ൊ and േ+ാ -> ോ cleanly
        cleaned = cleaned
          .replace(/([\u0D05-\u0D3A\u0D3E-\u0D4D])[ \t\u00A0\u200B\uFEFF]*([.\u2026\-–—~]+)[ \t\u00A0\u200B\uFEFF]*([\u0D02\u0D03\u0D3E-\u0D4D\u0D57]+)/g, "$1$3$2")
          .replace(/([\u0D05-\u0D3A\u0D3E-\u0D4D])[ \t\u00A0\u200B\uFEFF]+([\u0D02\u0D03\u0D3E-\u0D4D\u0D57]+)/g, "$1$2")
          .replace(/([\u0D02\u0D03\u0D3E-\u0D4D\u0D57])\1+/g, "$1")
          .normalize("NFC");
        // Remove unbracketed singer cues: start-of-line "F :", "M :", "A :" or inline Malayalam-glued "ഹല്ലേലുയാF :"
        cleaned = cleaned
          .replace(/^[FMA][ \t]*:[ \t]*/i, "")
          .replace(/([\u0D00-\u0D7F])[ \t]*[FMA][ \t]*:[ \t]*/g, "$1 ")
          .replace(/[ \t]{2,}/g, " ")
          .trim();
        // Remove standalone divider lines between stanzas (——, ---, ___, ───, ===)
        if (/^[\-–—_─━=~*·•\s]{2,}$/.test(cleaned) && !/[A-Za-z0-9\u0D00-\u0D7F]/.test(cleaned)) {
          return "";
        }
        // Remove section header lines like "--- Malayalam Lyrics ---", "--- Manglish Lyrics ---", "English Lyrics:"
        if (/^[\s\-–—_─━=~*·•]*(malayalam|manglish|english)?\s*lyrics[\s\-–—_─━=~*·•:]*$/i.test(cleaned)) {
          return "";
        }
        return cleaned;
      })
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();
  }

  function getSongSearchMatch(song, origIdx, rawQuery) {
    if (searchColorFilter && getSongColor(song) !== searchColorFilter) {
      return { matched: false, inLyricsOnly: false };
    }
    const q = String(rawQuery || "").trim().toLowerCase();
    if (!q) return { matched: true, inLyricsOnly: false };
    const numStr = String(origIdx + 1);
    const qNum = q.replace(/^#/, "");
    if (/^\d+$/.test(qNum) && numStr === qNum) return { matched: true, inLyricsOnly: false };
    const title = String(song.title || "").toLowerCase();
    if (title.includes(q)) return { matched: true, inLyricsOnly: false };
    const lyrics = cleanLyrics(song.lyrics || "").toLowerCase();
    if (lyrics.includes(q)) return { matched: true, inLyricsOnly: true };
    return { matched: false, inLyricsOnly: false };
  }

  function setColorFilter(colorKey) {
    searchColorFilter = searchColorFilter === colorKey ? "" : (colorKey || "");
    if (lastSongsList.length) render(lastSongsList, lastIsAdmin);
  }

  function toggleSearch() {
    searchOpen = !searchOpen;
    const wrap = document.getElementById("song-search-wrap");
    const btn = document.getElementById("btn-song-search");
    const input = document.getElementById("song-search-input");
    if (wrap) wrap.style.display = searchOpen ? "block" : "none";
    if (btn) {
      btn.classList.toggle("search-active", searchOpen);
      btn.setAttribute("aria-expanded", searchOpen ? "true" : "false");
    }
    if (searchOpen) {
      exitImmersive(false);
      if (input) {
        input.value = searchQuery;
        setTimeout(() => input.focus(), 30);
      }
      if (lastSongsList.length) render(lastSongsList, lastIsAdmin);
    } else if (searchQuery || searchColorFilter) {
      searchQuery = "";
      searchColorFilter = "";
      if (input) input.value = "";
      render(lastSongsList, lastIsAdmin);
    }
    requestAnimationFrame(syncChromeLayout);
  }

  function setSearch(val) {
    searchQuery = String(val || "");
    render(lastSongsList, lastIsAdmin);
  }

  function pickFromSearch(idx) {
    const input = document.getElementById("song-search-input");
    if (input) input.blur();
    clearSearch(true);
    select(idx);
    setTimeout(() => {
      const activeTab = document.querySelector("#song-tabs .song-tab.active");
      if (activeTab && activeTab.scrollIntoView) {
        activeTab.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
    }, 30);
  }

  function clearSearch(closeBar = false) {
    searchQuery = "";
    searchColorFilter = "";
    const input = document.getElementById("song-search-input");
    if (input) input.value = "";
    if (closeBar) {
      searchOpen = false;
      const wrap = document.getElementById("song-search-wrap");
      const btn = document.getElementById("btn-song-search");
      if (wrap) wrap.style.display = "none";
      if (btn) {
        btn.classList.remove("search-active");
        btn.setAttribute("aria-expanded", "false");
      }
    }
    if (lastSongsList.length) render(lastSongsList, lastIsAdmin);
  }

  function onSearchKeydown(ev) {
    if (ev.key === "Escape") {
      clearSearch(true);
      return;
    }
    if (ev.key === "Enter") {
      ev.preventDefault();
      const firstMatchIdx = lastSongsList.findIndex((s, i) => getSongSearchMatch(s, i, searchQuery).matched);
      if (firstMatchIdx !== -1) {
        pickFromSearch(firstMatchIdx);
      }
    }
  }

  // ---------- XSS-Safe Hymnal Lyrics Reader Renderer ----------

  const CHORUS_RE = /^(chorus|refrain|pallavi|anupallavi|കോറസ്|പല്ലവി|അനുപല്ലവി)(?:\s*[:\-–—.]\s*(.*)|\s*)$/i;
  const SECTION_RE = /^(verse\s*\d*|charanam\s*\d*|bridge|pre-?chorus|outro|ചരണം\s*\d*)(?:\s*[:\-–—.]\s*(.*)|\s*)$/i;
  const CREDIT_RE = /\b(parody\s+lyric|tune|original|music|lyrics\s*by|composed\s*by)\s*:/i;
  const REPEAT_TOKEN_RE = /(?:[\-–—.]\s*)?\(\s*(?:x\s*(\d{1,2})|(\d{1,2})\s*x?)\s*\)/gi;
  const TRAILING_CUE_RE = /\s*\(([^()]{2,64}(?:\.\.|…+)[^()]*)\)\s*$/;

  function detectScript(text) {
    const str = String(text || "");
    const mlMatches = str.match(/[\u0D00-\u0D7F]/g);
    const latinMatches = str.match(/[A-Za-z]/g);
    const mlCount = mlMatches ? mlMatches.length : 0;
    const latinCount = latinMatches ? latinMatches.length : 0;
    const total = mlCount + latinCount;
    if (total === 0) return "latin";
    return mlCount / total >= 0.25 ? "ml" : "latin";
  }

  function normalizeStanzaFingerprint(text) {
    return String(text || "")
      .toLowerCase()
      .replace(/[\s\-–—.,;:!?'"()\[\]]+/g, "")
      .trim();
  }

  function buildLineElement(rawLine) {
    const p = document.createElement("p");
    p.className = "sb-line";
    let lineText = String(rawLine || "");
    let cueText = "";

    const cueMatch = lineText.match(TRAILING_CUE_RE);
    if (cueMatch && cueMatch[1]) {
      cueText = cueMatch[1].replace(/\.{2,}/g, "…").trim();
      lineText = lineText.slice(0, cueMatch.index).trimEnd();
    }

    let lastIndex = 0;
    REPEAT_TOKEN_RE.lastIndex = 0;
    let m;
    while ((m = REPEAT_TOKEN_RE.exec(lineText)) !== null) {
      if (m.index > lastIndex) {
        p.appendChild(document.createTextNode(lineText.slice(lastIndex, m.index)));
      }
      const count = m[1] || m[2] || "2";
      const badge = document.createElement("span");
      badge.className = "sb-repeat-badge";
      badge.setAttribute("aria-label", `Repeat ${count} times`);
      badge.textContent = `×${count}`;
      p.appendChild(document.createTextNode(" "));
      p.appendChild(badge);
      lastIndex = m.index + m[0].length;
    }
    if (lastIndex < lineText.length) {
      p.appendChild(document.createTextNode(lineText.slice(lastIndex)));
    }
    if (cueText) {
      const cueEl = document.createElement("span");
      cueEl.className = "sb-cue-tag";
      cueEl.textContent = `↩ ${cueText}`;
      p.appendChild(document.createTextNode(" "));
      p.appendChild(cueEl);
    }
    return p;
  }

  function toggleManglishView(forceState) {
    const current = lastSongsList[activeIdx];
    const hasMl =
      current &&
      window.MalayalamToManglish &&
      typeof window.MalayalamToManglish.hasMalayalam === "function" &&
      window.MalayalamToManglish.hasMalayalam(`${current.title || ""}\n${current.lyrics || ""}`);

    const next = typeof forceState === "boolean" ? forceState : !manglishViewMode;
    if (next && !hasMl) {
      manglishViewMode = false;
      if (window.showToast) window.showToast("This song is already in English / Manglish");
      return;
    }
    manglishViewMode = next;
    exitImmersive(true);
    if (lastSongsList.length) render(lastSongsList, lastIsAdmin);
    if (window.showToast) {
      window.showToast(manglishViewMode ? "അ→Aa Manglish Full-Screen Read Mode" : "↩ Showing original Malayalam lyrics");
    }
  }

  function renderLyricsReader(boxEl, song, idx, list) {
    if (!boxEl || !song) return;
    const rawCleaned = cleanLyrics(song.lyrics || "");
    const hasMl =
      window.MalayalamToManglish &&
      typeof window.MalayalamToManglish.hasMalayalam === "function" &&
      window.MalayalamToManglish.hasMalayalam(`${song.title || ""}\n${rawCleaned}`);
    const isManglishActive = Boolean(manglishViewMode && hasMl);
    const cleaned = isManglishActive ? window.MalayalamToManglish.convertText(rawCleaned) : rawCleaned;
    const displayTitle =
      isManglishActive && window.MalayalamToManglish.hasMalayalam(song.title || "")
        ? window.MalayalamToManglish.convertTitle(song.title || "")
        : song.title || "Untitled Carol";
    const songScript = isManglishActive ? "latin" : detectScript(`${displayTitle}\n${cleaned}`);
    const songColor = getSongColor(song);

    const frag = document.createDocumentFragment();
    const inner = document.createElement("div");
    inner.className = "sb-reader-inner";

    // 1. Dignified Hymn Header inside the reading canvas
    const header = document.createElement("header");
    header.className = "sb-hymn-header";

    const metaRow = document.createElement("div");
    metaRow.className = "sb-hymn-meta";

    const numPill = document.createElement("span");
    numPill.className = "sb-hymn-num";
    if (songColor) {
      const dot = document.createElement("span");
      dot.className = `song-color-dot song-dot-${songColor}`;
      dot.setAttribute("aria-hidden", "true");
      numPill.appendChild(dot);
    }
    numPill.appendChild(document.createTextNode(`Song #${idx + 1} of ${list.length}`));
    metaRow.appendChild(numPill);

    const scriptBadge = document.createElement("span");
    scriptBadge.className = "sb-script-badge";
    scriptBadge.textContent = isManglishActive ? "Manglish" : songScript === "ml" ? "മലയാളം" : "English / Manglish";
    metaRow.appendChild(scriptBadge);
    header.appendChild(metaRow);

    const titleEl = document.createElement("h3");
    titleEl.className = `sb-hymn-title ${detectScript(displayTitle) === "ml" ? "sb-script-ml" : "sb-script-latin"}`;
    titleEl.textContent = displayTitle;
    header.appendChild(titleEl);
    inner.appendChild(header);

    // Inline Manglish Read-Mode Action Bar (scrolls naturally with lyrics; Save / Edit / Revert)
    if (isManglishActive) {
      const banner = document.createElement("div");
      banner.className = "sb-manglish-banner";

      const lbl = document.createElement("span");
      lbl.className = "sb-manglish-banner-label";
      lbl.textContent = "✨ Manglish Read Mode";
      banner.appendChild(lbl);

      const actions = document.createElement("div");
      actions.className = "sb-manglish-banner-actions";

      const saveBtn = document.createElement("button");
      saveBtn.type = "button";
      saveBtn.className = "mini-btn mint";
      saveBtn.textContent = "💾 Save Manglish";
      saveBtn.addEventListener("click", () => {
        if (window.saveCurrentManglishView) window.saveCurrentManglishView();
      });
      actions.appendChild(saveBtn);

      const editBtn = document.createElement("button");
      editBtn.type = "button";
      editBtn.className = "mini-btn gold";
      editBtn.textContent = "✏️ Edit";
      editBtn.addEventListener("click", () => {
        if (window.convertCurrentSongToManglish) window.convertCurrentSongToManglish();
      });
      actions.appendChild(editBtn);

      const backBtn = document.createElement("button");
      backBtn.type = "button";
      backBtn.className = "mini-btn";
      backBtn.textContent = "↩ മലയാളം";
      backBtn.addEventListener("click", () => toggleManglishView(false));
      actions.appendChild(backBtn);

      banner.appendChild(actions);
      inner.appendChild(banner);
    }

    // 2. Stanza Parsing with Implicit & Explicit Chorus Detection
    const rawBlocks = cleaned ? cleaned.split(/\n{2,}/).map((b) => b.trim()).filter(Boolean) : [];
    const blockCounts = {};
    rawBlocks.forEach((b) => {
      const lines = b.split("\n").filter(Boolean);
      if (lines.length >= 1 && lines.length <= 4) {
        const fp = normalizeStanzaFingerprint(b);
        if (fp.length >= 10) blockCounts[fp] = (blockCounts[fp] || 0) + 1;
      }
    });

    rawBlocks.forEach((block, bIdx) => {
      const lines = block.split("\n").map((l) => l.trim()).filter(Boolean);
      if (!lines.length) return;
      const stanzaScript = detectScript(block);
      const sec = document.createElement("section");
      sec.setAttribute("lang", stanzaScript === "ml" ? "ml" : "en");

      // Credit / Tune preamble detection on opening 1–2 line stanza
      if (bIdx === 0 && lines.length <= 2 && CREDIT_RE.test(block)) {
        sec.className = "sb-stanza sb-stanza-meta";
        lines.forEach((ln) => {
          const p = document.createElement("p");
          p.className = "sb-meta-line";
          p.textContent = ln;
          sec.appendChild(p);
        });
        inner.appendChild(sec);
        return;
      }

      let isChorus = false;
      let labelText = "";
      let contentLines = lines;

      const chMatch = lines[0].match(CHORUS_RE);
      const secMatch = !chMatch ? lines[0].match(SECTION_RE) : null;

      if (chMatch) {
        isChorus = true;
        labelText = chMatch[1];
        const rest = (chMatch[2] || "").trim();
        contentLines = rest ? [rest, ...lines.slice(1)] : lines.slice(1);
      } else if (secMatch) {
        labelText = secMatch[1];
        const rest = (secMatch[2] || "").trim();
        contentLines = rest ? [rest, ...lines.slice(1)] : lines.slice(1);
      } else {
        const fp = normalizeStanzaFingerprint(block);
        if (lines.length <= 4 && fp.length >= 10 && blockCounts[fp] >= 2) {
          isChorus = true;
          labelText = stanzaScript === "ml" ? "പല്ലവി · Refrain" : "Refrain";
        }
      }

      sec.className = `sb-stanza ${stanzaScript === "ml" ? "sb-script-ml" : "sb-script-latin"}${isChorus ? " sb-stanza-chorus" : ""}`;

      if (labelText) {
        const lbl = document.createElement("div");
        lbl.className = "sb-stanza-label";
        lbl.textContent = labelText;
        sec.appendChild(lbl);
      }

      contentLines.forEach((ln) => {
        sec.appendChild(buildLineElement(ln));
      });
      inner.appendChild(sec);
    });

    // 3. Bottom Prev / Next Song Navigation (1-tap transition without scrolling back up!)
    if (list.length > 1) {
      const prevIdx = (idx - 1 + list.length) % list.length;
      const nextIdx = (idx + 1) % list.length;
      const nav = document.createElement("nav");
      nav.className = "sb-song-nav";
      nav.setAttribute("aria-label", "Previous and Next Song");

      const prevBtn = document.createElement("button");
      prevBtn.type = "button";
      prevBtn.className = "sb-nav-btn sb-nav-prev";
      const prevKicker = document.createElement("span");
      prevKicker.className = "sb-nav-kicker";
      prevKicker.textContent = "← Previous";
      const prevTitle = document.createElement("span");
      prevTitle.className = "sb-nav-title";
      prevTitle.textContent = `#${prevIdx + 1} ${list[prevIdx].title || "Song"}`;
      prevBtn.appendChild(prevKicker);
      prevBtn.appendChild(prevTitle);
      prevBtn.addEventListener("click", () => {
        select(prevIdx);
        scrollActiveTabIntoView();
      });

      const nextBtn = document.createElement("button");
      nextBtn.type = "button";
      nextBtn.className = "sb-nav-btn sb-nav-next";
      const nextKicker = document.createElement("span");
      nextKicker.className = "sb-nav-kicker";
      nextKicker.textContent = "Next Song →";
      const nextTitle = document.createElement("span");
      nextTitle.className = "sb-nav-title";
      nextTitle.textContent = `#${nextIdx + 1} ${list[nextIdx].title || "Song"}`;
      nextBtn.appendChild(nextKicker);
      nextBtn.appendChild(nextTitle);
      nextBtn.addEventListener("click", () => {
        select(nextIdx);
        scrollActiveTabIntoView();
      });

      nav.appendChild(prevBtn);
      nav.appendChild(nextBtn);
      inner.appendChild(nav);
    }

    frag.appendChild(inner);
    boxEl.style.fontSize = `${fontScale}rem`;
    boxEl.textContent = "";
    boxEl.appendChild(frag);
  }

  function scrollActiveTabIntoView() {
    setTimeout(() => {
      const activeTab = document.querySelector("#song-tabs .song-tab.active");
      if (activeTab && activeTab.scrollIntoView) {
        activeTab.scrollIntoView({ behavior: "smooth", inline: "center", block: "nearest" });
      }
    }, 30);
  }

  function render(songs, isAdmin) {
    const list = songs && songs.length ? songs : window.CAROL_APP_CONFIG.DEFAULT_SONGS;
    lastSongsList = list;
    lastIsAdmin = Boolean(isAdmin);
    if (activeIdx >= list.length) activeIdx = 0;

    const tabsEl = document.getElementById("song-tabs");
    const dropEl = document.getElementById("song-search-dropdown");
    const boxEl = document.getElementById("song-lyrics-box");
    const editBtn = document.getElementById("btn-edit-song");
    const delBtn = document.getElementById("btn-delete-song");
    const manglishBtn = document.getElementById("btn-manglish-song");
    const karaokeBar = document.getElementById("karaoke-player-bar");
    const countEl = document.getElementById("song-search-count");

    const q = searchQuery.trim();
    const matched = list
      .map((s, idx) => {
        const m = getSongSearchMatch(s, idx, q);
        return m.matched ? { s, idx, inLyricsOnly: m.inLyricsOnly, color: getSongColor(s) } : null;
      })
      .filter(Boolean);

    if (countEl) {
      countEl.textContent = q || searchColorFilter ? `${matched.length}/${list.length}` : `${list.length} songs`;
    }

    if (dropEl && searchOpen) {
      const colorCounts = {};
      list.forEach((s) => {
        const c = getSongColor(s);
        if (c) colorCounts[c] = (colorCounts[c] || 0) + 1;
      });
      const usedColors = VALID_SONG_COLORS.filter((c) => colorCounts[c] > 0);
      const colorFilterHtml = usedColors.length
        ? `<div class="song-color-filter-bar"><button type="button" class="song-color-chip ${!searchColorFilter ? "active" : ""}" onclick="CarolSongbook.setColorFilter('')">All (${list.length})</button>${usedColors
            .map(
              (c) =>
                `<button type="button" class="song-color-chip ${searchColorFilter === c ? "active" : ""}" onclick="CarolSongbook.setColorFilter('${c}')"><span class="song-color-dot song-dot-${c}"></span>${SONG_COLOR_LABELS[c]} (${colorCounts[c]})</button>`
            )
            .join("")}</div>`
        : "";

      const pillsHtml = matched.length
        ? matched
            .map(({ s, idx, inLyricsOnly, color }) => {
              const dotHtml = color ? `<span class="song-color-dot song-dot-${color}" aria-hidden="true"></span>` : "";
              const colorCls = color ? ` song-color-${color}` : "";
              return `<button type="button" class="song-drop-pill${colorCls} ${idx === activeIdx ? "active" : ""}" role="option" aria-selected="${idx === activeIdx ? "true" : "false"}" onclick="CarolSongbook.pickFromSearch(${idx})">${dotHtml}<span class="song-drop-num">#${idx + 1}</span><span class="song-drop-title">${window.escapeHtml(s.title)}${s.karaoke_audio_url ? " 🎵" : ""}</span>${inLyricsOnly ? `<span class="song-match-tag">lyrics</span>` : ""}</button>`;
            })
            .join("")
        : `<span class="song-search-empty">No songs match${q ? ` "${window.escapeHtml(q)}"` : " this color group"}</span>`;

      dropEl.innerHTML = `${colorFilterHtml}${pillsHtml}`;
    }

    if (tabsEl) {
      tabsEl.innerHTML = matched.length
        ? matched
            .map(({ s, idx, color }) => {
              const dotHtml = color ? `<span class="song-color-dot song-dot-${color}" aria-hidden="true"></span>` : "";
              const colorCls = color ? ` song-color-${color}` : "";
              return `<button class="song-tab${colorCls} ${idx === activeIdx ? "active" : ""}" onclick="CarolSongbook.select(${idx})">${dotHtml}${idx + 1}. ${window.escapeHtml(s.title)}${s.karaoke_audio_url ? " 🎵" : ""}${s.sessionPending ? " (Pending)" : ""}</button>`;
            })
            .join("")
        : `<span class="song-search-empty">No songs match${q ? ` "${window.escapeHtml(q)}"` : " this color group"}</span>`;
    }

    const current = list[activeIdx];
    currentSongTitle = current.title || "Christmas Carol Karaoke";
    const hasMlCurrent =
      window.MalayalamToManglish &&
      typeof window.MalayalamToManglish.hasMalayalam === "function" &&
      window.MalayalamToManglish.hasMalayalam(`${current.title || ""}\n${current.lyrics || ""}`);
    if (!hasMlCurrent) manglishViewMode = false;

    if (boxEl) {
      applySongbookTheme();
      renderLyricsReader(boxEl, current, activeIdx, list);
    }

    if (manglishBtn) {
      manglishBtn.style.display = hasMlCurrent ? "inline-flex" : "none";
      manglishBtn.classList.toggle("manglish-active", Boolean(manglishViewMode && hasMlCurrent));
      manglishBtn.setAttribute("aria-pressed", manglishViewMode && hasMlCurrent ? "true" : "false");
      manglishBtn.textContent = manglishViewMode && hasMlCurrent ? "↩ മലയാളം" : "അ→Aa Manglish";
    }
    if (editBtn) {
      // Allow both Admins AND regular ward members to edit any song & submit for approval
      editBtn.style.display = "inline-flex";
    }
    if (delBtn) {
      const canDelete = isAdmin || current.localOnly || current.sessionPending;
      delBtn.style.display = canDelete ? "inline-flex" : "none";
    }

    // Conditional Audio-Only Karaoke Bar (direct audio OR YouTube audio-only; strictly hidden if none)
    const trackUrl = (current.karaoke_audio_url || "").trim();
    if (karaokeBar) {
      const ytId = extractYouTubeId(trackUrl);
      if (ytId) {
        if (mode !== "youtube" || currentYtId !== ytId) {
          stopAudio();
          mode = "youtube";
          currentYtId = ytId;
          loadYouTubeApiIfNeeded(ytId);
        }
        karaokeBar.style.display = "flex";
        syncAudioUI();
      } else if (trackUrl && /^https?:\/\//i.test(trackUrl)) {
        const a = ensureHtml5Audio();
        if (mode !== "html5" || a.src !== trackUrl) {
          stopAudio();
          mode = "html5";
          currentYtId = "";
          a.src = trackUrl;
        }
        karaokeBar.style.display = "flex";
        syncAudioUI();
      } else {
        stopAudio();
        mode = "none";
        currentYtId = "";
        karaokeBar.style.display = "none";
      }
    }
    requestAnimationFrame(() => {
      syncChromeLayout();
      updateReadingProgress();
    });
  }

  function select(idx) {
    stopAudio();
    playbackSpeed = 1;
    applyPlaybackSpeed();
    activeIdx = idx;
    manglishViewMode = false;
    exitImmersive(true);
    if (window.renderCurrentSongbook) window.renderCurrentSongbook();
  }

  function applyFontScale(nextScale, announce = true) {
    const clamped = Math.round(Math.min(MAX_FONT_SCALE, Math.max(MIN_FONT_SCALE, nextScale)) * 100) / 100;
    const hitLimit = clamped === fontScale && nextScale !== fontScale;
    fontScale = clamped;
    try {
      localStorage.setItem(FONT_SCALE_KEY, String(fontScale));
    } catch (e) {}
    const boxEl = document.getElementById("song-lyrics-box");
    if (boxEl) boxEl.style.fontSize = `${fontScale}rem`;
    requestAnimationFrame(updateReadingProgress);
    if (announce && window.showToast) {
      const pct = Math.round((fontScale / DEFAULT_FONT_SCALE) * 100);
      window.showToast(hitLimit ? `Lyrics size limit (${pct}%)` : `Lyrics size: ${pct}%`);
    }
  }

  function adjustFont(delta) {
    applyFontScale(fontScale + delta, true);
  }

  function resetFont() {
    applyFontScale(DEFAULT_FONT_SCALE, true);
  }

  function cleanExtractedMarkdown(rawMarkdown) {
    let title = "";
    const titleMatch = rawMarkdown.match(/^Title:\s*(.+)$/m);
    if (titleMatch) {
      title = titleMatch[1]
        .replace(/\s*[-|–—]\s*MADELY.*$/i, "")
        .replace(/\s*(Malayalam\s*(&|and)\s*Manglish|Malayalam|Manglish|Christian\s+Devotional\s+Song|Song)?\s*Lyrics.*$/i, "")
        .trim();
    }

    // Detect direct audio URL OR YouTube karaoke URL anywhere in the page (including Media section)
    let karaoke_audio_url = "";
    const audioMatch = rawMarkdown.match(/(https?:\/\/[^\s)"'<>]+\.(?:mp3|m4a|ogg|wav)(?:\?[^\s)"'<>]*)?)/i);
    if (audioMatch) {
      karaoke_audio_url = audioMatch[1];
    } else {
      const ytMatch = rawMarkdown.match(/(https?:\/\/(?:www\.)?(?:youtube\.com\/watch\?[^\s)"'<>]*v=[A-Za-z0-9_-]{11}|youtu\.be\/[A-Za-z0-9_-]{11}))/i);
      if (ytMatch) karaoke_audio_url = ytMatch[1];
    }

    let body = rawMarkdown;
    const contentIdx = body.indexOf("Markdown Content:");
    if (contentIdx !== -1) body = body.slice(contentIdx + "Markdown Content:".length);

    const stopMarkers = [
      /\n###\s*Media\b/i,
      /\n###\s*Related\b/i,
      /\n###\s*Comments\b/i,
      /\n###\s*Leave a Reply\b/i
    ];
    for (const marker of stopMarkers) {
      const m = body.search(marker);
      if (m !== -1) body = body.slice(0, m);
    }

    body = body
      .replace(/!\[Image\s*\d*:\s*([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/!\[[^\]]*\]\([^)]+\)/g, "")
      .replace(/\[\]\([^)]+\)/g, "")
      .replace(/^[\s|]*A\s+A\s+A\s*$/gm, "")
      .replace(/^\*\*My Notes\*\*\s*$/gim, "")
      .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
      .replace(/^\*\*([MFA])\*\*\s*/gm, "[$1] ")
      .replace(/^#{1,6}\s*(.+)$/gm, "\n--- $1 ---")
      .replace(/\*\*(.+?)\*\*/g, "$1")
      .replace(/__([^_]+)__/g, "$1")
      .split(/\r?\n/)
      .map((line) => line.replace(/^\|+\s*$/, "").trimEnd())
      .join("\n")
      .replace(/\n{3,}/g, "\n\n")
      .trim();

    return { title, lyrics: body, karaoke_audio_url };
  }

  async function fetchFromUrl(url) {
    const creds = window.getSupabaseCredentials();
    if (creds.url && creds.anonKey) {
      try {
        const resp = await fetch(`${creds.url}/functions/v1/madely-lyrics`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            Authorization: `Bearer ${creds.anonKey}`,
            apikey: creds.anonKey
          },
          body: JSON.stringify({ url })
        });
        if (resp.ok) {
          const data = await resp.json();
          if (data && data.ok && data.lyrics && data.lyrics.length > 20) {
            return {
              title: data.title || "",
              lyrics: data.lyrics,
              karaoke_audio_url: data.karaoke_audio_url || ""
            };
          }
        }
      } catch (e) {}
    }

    const resp = await fetch(`https://r.jina.ai/${url}`, { headers: { Accept: "text/plain" } });
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const raw = await resp.text();
    const parsed = cleanExtractedMarkdown(raw);
    parsed.lyrics = cleanLyrics(parsed.lyrics);
    if (!parsed.lyrics || parsed.lyrics.length < 20) {
      throw new Error("Could not extract lyrics from that page");
    }
    return parsed;
  }

  return {
    render,
    select,
    adjustFont,
    resetFont,
    toggleTheme,
    applySongbookTheme,
    toggleSearch,
    setSearch,
    setColorFilter,
    getSongColor,
    pickFromSearch,
    clearSearch,
    onSearchKeydown,
    stopAudio,
    togglePlay,
    seekTo,
    skipBy,
    cycleSpeed,
    fetchFromUrl,
    cleanLyrics,
    enterImmersive,
    exitImmersive,
    toggleManglishView,
    isManglishView: () => manglishViewMode,
    resetManglishView: () => {
      manglishViewMode = false;
    },
    syncChromeLayout,
    onModalOpen,
    getActiveIdx: () => activeIdx,
    setActiveIdx: (i) => {
      stopAudio();
      activeIdx = i;
    }
  };
})();
