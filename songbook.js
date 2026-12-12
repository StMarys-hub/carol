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
  let activeIdx = 0;
  let fontScale = 1.08;
  let searchQuery = "";
  let searchColorFilter = "";
  let searchOpen = false;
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
    if (boxEl) {
      boxEl.style.fontSize = `${fontScale}rem`;
      boxEl.textContent = cleanLyrics(current.lyrics || "");
    }

    if (manglishBtn) {
      const hasMl =
        window.MalayalamToManglish &&
        typeof window.MalayalamToManglish.hasMalayalam === "function" &&
        window.MalayalamToManglish.hasMalayalam(`${current.title || ""}\n${current.lyrics || ""}`);
      manglishBtn.style.display = hasMl ? "inline-flex" : "none";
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
  }

  function select(idx) {
    stopAudio();
    playbackSpeed = 1;
    applyPlaybackSpeed();
    activeIdx = idx;
    if (window.renderCurrentSongbook) window.renderCurrentSongbook();
  }

  function adjustFont(delta) {
    fontScale = Math.min(1.65, Math.max(0.85, fontScale + delta));
    const boxEl = document.getElementById("song-lyrics-box");
    if (boxEl) boxEl.style.fontSize = `${fontScale}rem`;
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
    getActiveIdx: () => activeIdx,
    setActiveIdx: (i) => {
      stopAudio();
      activeIdx = i;
    }
  };
})();
