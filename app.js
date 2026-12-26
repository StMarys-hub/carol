/* St. Mary's Multi-Ward Christmas Carol PWA (W1–W5)
 * Zero frontend secrets, zero public PII, strict per-ward isolation,
 * Supabase Gatekeeper RPCs + PII-free Realtime + Offline Cache + 4-Tab Admin Portal
 */

// Register Service Worker for /carol/
if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("./sw.js").catch(() => {});
  });
}

// ---------- Cross-Platform PWA Install (Android Chrome + iPhone Safari) ----------
let deferredInstallPrompt = null;

function isAppAlreadyInstalled() {
  return (
    window.matchMedia("(display-mode: standalone)").matches ||
    window.navigator.standalone === true
  );
}

function isIosDevice() {
  return /iphone|ipad|ipod/i.test(navigator.userAgent || "") ||
    (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
}

function updateInstallBarVisibility() {
  const bar = document.getElementById("bottom-install-bar");
  if (!bar) return;
  if (isAppAlreadyInstalled() || sessionStorage.getItem("carol_install_dismissed")) {
    bar.classList.add("hidden");
  } else {
    bar.classList.remove("hidden");
  }
}

window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstallPrompt = e;
  updateInstallBarVisibility();
});

window.addEventListener("appinstalled", () => {
  deferredInstallPrompt = null;
  const bar = document.getElementById("bottom-install-bar");
  if (bar) bar.classList.add("hidden");
  showToast("🎉 St. Mary's Carol App installed!");
});

function dismissBottomInstallBar() {
  sessionStorage.setItem("carol_install_dismissed", "1");
  const bar = document.getElementById("bottom-install-bar");
  if (bar) bar.classList.add("hidden");
}

function detectIosInstallContext() {
  const ua = navigator.userAgent || "";
  const isIpad = /iPad/i.test(ua) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const isIos = /iPhone|iPad|iPod/i.test(ua) || isIpad;
  const isIosAltBrowser = /CriOS|FxiOS|EdgiOS/i.test(ua);
  const isInAppBrowser = /FBAN|FBAV|Instagram|WhatsApp|Line|MicroMessenger/i.test(ua);
  return { isIos, isIpad, isIosAltBrowser, isInAppBrowser };
}

function openIosVisualPointer(pointTopRight = false, deviceLabel = "iPhone") {
  const el = document.getElementById("ios-install-pointer");
  const card = document.getElementById("ios-install-pointer-card");
  if (!el) return;
  el.classList.toggle("is-ipad", !!pointTopRight);
  if (card) card.classList.toggle("is-ipad", !!pointTopRight);
  const devEl = document.getElementById("ios-pointer-device-name");
  const whereEl = document.getElementById("ios-pointer-where");
  if (devEl) devEl.textContent = deviceLabel;
  if (whereEl) whereEl.textContent = pointTopRight ? "top-right" : "below";
  el.classList.remove("hidden");
}

function closeIosVisualPointer() {
  const el = document.getElementById("ios-install-pointer");
  if (el) el.classList.add("hidden");
}

async function handleInstallAppClick() {
  // 1. Android / Desktop Chrome / Edge native 1-tap install prompt
  if (deferredInstallPrompt) {
    deferredInstallPrompt.prompt();
    try {
      const choice = await deferredInstallPrompt.userChoice;
      if (choice && choice.outcome === "accepted") {
        dismissBottomInstallBar();
      }
    } catch (e) {}
    deferredInstallPrompt = null;
    return;
  }

  // 2. Always show the centered Install Guide Modal + on Apple devices ALSO show the floating Visual Pointer Card
  const ios = detectIosInstallContext();
  const body = document.getElementById("install-guide-body");
  if (ios.isIos) {
    const devName = ios.isIpad ? "iPad" : "iPhone";
    const shareAtTopRight = ios.isIpad || ios.isIosAltBrowser;
    if (ios.isInAppBrowser) {
      body.innerHTML = `
        <p style="margin-bottom:8px;">Open in <strong>Safari</strong> to add this app to your <strong style="color:var(--accent-gold);">${devName}</strong>:</p>
        <ol style="padding-left:20px; display:flex; flex-direction:column; gap:7px; margin-bottom:8px;">
          <li>Tap the <strong>Safari</strong> compass icon (or <strong>📋 Copy Link</strong> and paste in Safari).</li>
          <li>Tap <strong>Share (□↑)</strong> at the bottom → <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong>.</li>
        </ol>
      `;
    } else {
      body.innerHTML = `
        <p style="margin-bottom:8px;">Add to your <strong style="color:var(--accent-gold);">${devName}</strong> Home Screen in 3 easy taps:</p>
        <ol style="padding-left:20px; display:flex; flex-direction:column; gap:7px; margin-bottom:8px;">
          <li>Tap <strong>Share (□↑)</strong> ${shareAtTopRight ? "at the <strong>top-right</strong>" : "at the <strong>bottom</strong>"}.</li>
          <li>Scroll down &amp; tap <strong>Add to Home Screen</strong>.</li>
          <li>Tap <strong>Add</strong>.</li>
        </ol>
        <p style="font-size:0.82rem; color:var(--text-muted);">Done! Open the app anytime from your Home Screen.</p>
      `;
    }
    // Show floating pointer card pointing directly at Safari/Chrome Share button
    openIosVisualPointer(shareAtTopRight, devName);
  } else {
    body.innerHTML = `
      <p style="margin-bottom:8px;"><strong style="color:var(--accent-mint);">Android (Chrome):</strong></p>
      <ol style="padding-left:20px; display:flex; flex-direction:column; gap:6px; margin-bottom:12px;">
        <li>Tap <strong>⋮ Menu</strong> (top-right).</li>
        <li>Tap <strong>Install app</strong> or <strong>Add to Home screen</strong>.</li>
      </ol>
      <p style="margin-bottom:6px;"><strong style="color:var(--accent-gold);">iPhone / iPad (Safari):</strong></p>
      <p>Tap <strong>Share (□↑)</strong> at the bottom → <strong>Add to Home Screen</strong> → <strong>Add</strong>.</p>
    `;
  }
  document.getElementById("install-guide-modal").classList.add("open");
}

// ---------- Global App State ----------
const CFG = window.CAROL_APP_CONFIG;
let sbClient = null;
let realtimeChannel = null;
let realtimeChannelWardId = null;
let realtimeState = "IDLE"; // "IDLE" | "JOINING" | "SUBSCRIBED" | "CLOSED" | "ERROR"
let realtimeReconnectTimer = null;
let realtimeRetryAttempt = 0;

const CLIENT_INSTANCE_ID =
  typeof crypto !== "undefined" && crypto.randomUUID
    ? crypto.randomUUID()
    : `cli-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;

let activeWardId = resolveInitialWard();
let wardPayload = null;        // Unlocked data for activeWardId
let activeDayId = null;
let lastSyncedAt = null;
let lastSuccessfulSyncMs = 0;
let adminSession = { unlocked: false, code: "", pin: "", role: null, wardId: null, isToken: false };
let parsedImportRows = [];
let optimizerDraft = [];

let prefs = loadPrefs();
let snapshotOpen = false;
let searchQuery = "";
let gpsWatchId = null;
let userCoords = null;
let wakeLockSentinel = null;
let completedExpanded = false;
let justUpdatedHeroUntilMs = 0;

// Backend capability detection + zero-bcrypt token cache (Pre-008 & Post-008 seamless dual mode)
let serverCapabilities = {
  hasMigration008: null, // null = unknown, true = 008 active, false = pre-008 fallback
  readToken: null,
  readTokenWardId: null,
  structureHash: null,
  latestUpdatedAt: null,
  serverClockOffsetMs: 0
};

// Serialized Coordinator write pipeline & truthful save status
let writeChain = Promise.resolve();
let activeWriteCount = 0;
let syncEpoch = 0;
let activeSyncPromise = null;
let liveTransitionCooldownUntilMs = 0;
let lastBroadcastReconcileAtMs = 0;
let broadcastReconcileTimer = null;
let safetyPollTimer = null;
let statusTickerId = null;
let statusTickerTick = 0;
let lastRenderedLiveEtaSig = "";
let expiredBannerSyncInFlight = false;
let headerRefreshFlashTimer = null;

let coordSaveState = {
  status: "idle", // "idle" | "saving" | "saved" | "error" | "auth_expired"
  message: "",
  savedAtMs: 0,
  actionLabel: "",
  retryOp: null
};

// ---------- iPhone (iOS Safari / PWA) Dual-Layer Auth Vault (localStorage + IndexedDB + Storage Persist) ----------

let persistentStorageRequested = false;
function requestPersistentStorageOnce() {
  if (persistentStorageRequested) return;
  persistentStorageRequested = true;
  try {
    if (navigator.storage && typeof navigator.storage.persist === "function") {
      navigator.storage.persist().catch(() => {});
    }
  } catch (e) {}
}

function openAuthVaultDb() {
  return new Promise((resolve) => {
    try {
      if (typeof indexedDB === "undefined") return resolve(null);
      const req = indexedDB.open("carol_auth_vault_v1", 1);
      req.onupgradeneeded = () => {
        try {
          if (!req.result.objectStoreNames.contains("kv")) {
            req.result.createObjectStore("kv");
          }
        } catch (e) {}
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch (e) {
      resolve(null);
    }
  });
}

function authVaultPut(key, value) {
  openAuthVaultDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").put(String(value), key);
    } catch (e) {}
  });
}

function authVaultDelete(key) {
  openAuthVaultDb().then((db) => {
    if (!db) return;
    try {
      const tx = db.transaction("kv", "readwrite");
      tx.objectStore("kv").delete(key);
    } catch (e) {}
  });
}

function authVaultGet(key) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 300);
    openAuthVaultDb().then((db) => {
      if (!db) {
        clearTimeout(timer);
        return resolve(null);
      }
      try {
        const tx = db.transaction("kv", "readonly");
        const req = tx.objectStore("kv").get(key);
        req.onsuccess = () => {
          clearTimeout(timer);
          resolve(req.result !== undefined && req.result !== null ? String(req.result) : null);
        };
        req.onerror = () => {
          clearTimeout(timer);
          resolve(null);
        };
      } catch (e) {
        clearTimeout(timer);
        resolve(null);
      }
    });
  });
}

async function restoreAuthVaultForWard(wardId) {
  const w = (wardId || activeWardId || "").toUpperCase();
  if (!w) return;
  try {
    if (!localStorage.getItem(keyUserCode(w))) {
      const vPin = await authVaultGet(keyUserCode(w));
      if (vPin) localStorage.setItem(keyUserCode(w), vPin);
    }
    if (!localStorage.getItem(keyCoordSession(w))) {
      const vCoord = await authVaultGet(keyCoordSession(w));
      if (vCoord) localStorage.setItem(keyCoordSession(w), vCoord);
    }
  } catch (e) {}
}

// ---------- Coordinator Role Persistence (Stays Unlocked Until Explicitly Locked by User) ----------

function isCoordinatorActive() {
  return Boolean(adminSession.unlocked && adminSession.wardId === activeWardId && adminSession.code);
}

function keyCoordSession(wardId) {
  return `carol_coord_sess_${wardId}`;
}

function keyPendingOps(wardId) {
  return `carol_pending_ops_${wardId}`;
}

function saveCoordinatorSession(wardId, credential, role, isToken = false, rawPin = null) {
  const w = (wardId || activeWardId || "").toUpperCase();
  const normRole = role === "MASTER" ? "MASTER" : "WARD_ADMIN";
  const persistedPin =
    rawPin !== null && rawPin !== undefined && String(rawPin).trim()
      ? String(rawPin).trim()
      : adminSession.wardId === w && adminSession.pin
      ? adminSession.pin
      : !isToken
      ? String(credential || "")
      : "";
  adminSession = {
    unlocked: true,
    code: String(credential || ""),
    pin: persistedPin,
    role: normRole,
    wardId: w,
    isToken: !!isToken
  };
  const record = JSON.stringify({
    wardId: w,
    role: normRole,
    credential: adminSession.code,
    pin: persistedPin,
    isToken: !!isToken
  });
  try {
    sessionStorage.setItem(keyCoordSession(w), record);
  } catch (e) {}
  try {
    // Persist across reloads, tab closes, and multi-day caroling until user taps Lock
    localStorage.setItem(keyCoordSession(w), record);
    authVaultPut(keyCoordSession(w), record);
    requestPersistentStorageOnce();
  } catch (e) {}
}

function clearCoordinatorSession(wardId) {
  const w = (wardId || activeWardId || "").toUpperCase();
  adminSession = { unlocked: false, code: "", pin: "", role: null, wardId: null, isToken: false };
  coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
  try {
    if (w) sessionStorage.removeItem(keyCoordSession(w));
  } catch (e) {}
  try {
    if (w) localStorage.removeItem(keyCoordSession(w));
    if (w) localStorage.removeItem(keyPendingOps(w));
    if (w) authVaultDelete(keyCoordSession(w));
  } catch (e) {}
}

function restoreCoordinatorSession(wardId) {
  const w = (wardId || activeWardId || "").toUpperCase();
  let raw = null;
  try {
    raw = localStorage.getItem(keyCoordSession(w));
  } catch (e) {}
  if (!raw) {
    try {
      raw = sessionStorage.getItem(keyCoordSession(w));
    } catch (e) {}
  }
  if (!raw) {
    adminSession = { unlocked: false, code: "", pin: "", role: null, wardId: null, isToken: false };
    return false;
  }
  try {
    const parsed = JSON.parse(raw);
    if (!parsed || parsed.wardId !== w || (!parsed.credential && !parsed.pin)) {
      clearCoordinatorSession(w);
      return false;
    }
    const cred = String(parsed.credential || parsed.pin || "");
    const pin = String(parsed.pin || (!parsed.isToken ? cred : ""));
    adminSession = {
      unlocked: true,
      code: cred,
      pin,
      role: parsed.role === "MASTER" ? "MASTER" : "WARD_ADMIN",
      wardId: w,
      isToken: !!parsed.isToken
    };
    return true;
  } catch (e) {
    clearCoordinatorSession(w);
    return false;
  }
}

async function refreshCoordinatorTokenSilently(wardId) {
  const w = (wardId || activeWardId || "").toUpperCase();
  if (!sbClient || !adminSession.unlocked || adminSession.wardId !== w || !adminSession.pin) {
    return false;
  }
  try {
    const { data, error } = await sbClient.rpc("verify_ward_admin_code", {
      p_ward_id: w,
      p_admin_code: adminSession.pin
    });
    if (error || !data || !data.ok) return false;
    if (data.schema_version >= 8) serverCapabilities.hasMigration008 = true;
    updateServerClockOffset(data.server_now);
    const nextCred = data.admin_token || adminSession.pin;
    saveCoordinatorSession(w, nextCred, data.role || adminSession.role, !!data.admin_token, adminSession.pin);
    return true;
  } catch (e) {
    return false;
  }
}

async function verifyRestoredCoordinatorSession() {
  if (!isCoordinatorActive() || !sbClient) return;
  const checkWard = activeWardId;
  const checkCode = adminSession.code;
  try {
    const { data, error } = await sbClient.rpc("verify_ward_admin_code", {
      p_ward_id: checkWard,
      p_admin_code: checkCode
    });
    if (activeWardId !== checkWard) return;
    if (error) return; // Offline/transient: keep restored session until online check succeeds
    if (!data || !data.ok) {
      if (data && data.error === "INVALID_ADMIN_CODE") {
        // If cached 8h HMAC token expired overnight, silently mint a fresh token using saved PIN
        if (adminSession.isToken && adminSession.pin) {
          const refreshed = await refreshCoordinatorTokenSilently(checkWard);
          if (refreshed) {
            populateAdminControls();
            applyUiPrefs();
            render();
            return;
          }
        }
        clearCoordinatorSession(checkWard);
        applyUiPrefs();
        render();
        showToast("🔒 Coordinator PIN changed — please unlock again");
      }
      return;
    }
    if (data.schema_version >= 8) {
      serverCapabilities.hasMigration008 = true;
    }
    updateServerClockOffset(data.server_now);
    // Upgrade stored raw PIN to signed HMAC admin_token automatically on Post-008 (preserving pin for silent refresh)
    if (data.admin_token) {
      saveCoordinatorSession(checkWard, data.admin_token, data.role || adminSession.role, true, adminSession.pin);
    }
    populateAdminControls();
    applyUiPrefs();
    render();
  } catch (e) {}
}

// ---------- Dual-Mode Live Status Metadata (Pre-008 Fallback + Post-008 Native) ----------

const LIVE_META_REGEX = /\s*\[\[live:v1\|([^\]]+)\]\]\s*$/;

function parseMeetingPointWithLiveMeta(raw) {
  const str = String(raw || "");
  const m = str.match(LIVE_META_REGEX);
  if (!m) {
    return { cleanText: str.trim(), meta: null };
  }
  const cleanText = str.slice(0, m.index).trim();
  const fields = {};
  m[1].split("|").forEach((part) => {
    const idx = part.indexOf(":");
    if (idx > 0) {
      fields[part.slice(0, idx)] = part.slice(idx + 1);
    }
  });
  const status = fields.s === "at_home" ? "at_home" : fields.s === "moving" ? "moving" : null;
  const meta = status
    ? {
        dayId: fields.d || "",
        status,
        stopId: fields.h || "",
        arrivedAtMs: Number(fields.a) > 0 ? Number(fields.a) : 0,
        updatedAtMs: Number(fields.u) > 0 ? Number(fields.u) : 0
      }
    : null;
  return { cleanText, meta };
}

function encodeMeetingPointWithLiveMeta(rawMeetingPoint, meta) {
  const { cleanText } = parseMeetingPointWithLiveMeta(rawMeetingPoint);
  if (!meta || !meta.dayId || !meta.status) return cleanText;
  const tag = `[[live:v1|d:${meta.dayId}|s:${meta.status === "at_home" ? "at_home" : "moving"}|h:${meta.stopId || ""}|a:${Math.round(Number(meta.arrivedAtMs) || 0)}|u:${Math.round(Number(meta.updatedAtMs) || Date.now())}]]`;
  return cleanText ? `${cleanText} ${tag}` : tag;
}

function buildSafeWardSettingsPayload(overrides = {}) {
  const prev = (wardPayload && wardPayload.ward_settings) || {};
  const w = CFG.WARDS[activeWardId];
  return {
    default_visit_mins: Number(prev.default_visit_mins) || 20,
    drive_buffer_mins: parseBufferMins(prev.drive_buffer_mins, 6),
    meeting_point: prev.meeting_point || "",
    instructions_banner: prev.instructions_banner || "",
    coordinator_name: prev.coordinator_name || "",
    coordinator_phone: prev.coordinator_phone || "",
    whatsapp_group_name: prev.whatsapp_group_name || (w ? w.defaultWaGroup : ""),
    ...overrides
  };
}

function updateServerClockOffset(serverNowIso) {
  if (!serverNowIso) return;
  const ms = Date.parse(serverNowIso);
  if (Number.isFinite(ms)) {
    serverCapabilities.serverClockOffsetMs = ms - Date.now();
  }
}

function getAdjustedNowMs() {
  return Date.now() + (serverCapabilities.serverClockOffsetMs || 0);
}

function parseIsoMs(val) {
  if (!val) return 0;
  if (typeof val === "number") return Number.isFinite(val) ? val : 0;
  const ms = Date.parse(val);
  return Number.isFinite(ms) ? ms : 0;
}

function resolveDayLiveState(dayObj, houses, wardSettings) {
  const list = Array.isArray(houses) ? houses : [];
  if (!dayObj || !list.length) {
    return { status: "empty", stopId: null, arrivedAtMs: 0, coordinatorUpdatedAtMs: 0 };
  }
  const unvisited = list.filter((h) => !h.visited);
  const maxCheckedMs = list.reduce((acc, h) => Math.max(acc, parseIsoMs(h.checked_in_at)), 0);
  const parsedMp = parseMeetingPointWithLiveMeta(wardSettings && wardSettings.meeting_point);
  const legacyMeta = parsedMp.meta && parsedMp.meta.dayId === dayObj.id ? parsedMp.meta : null;

  const nativeCoordMs = parseIsoMs(dayObj.coordinator_updated_at);
  const lastActualMs = parseIsoMs(dayObj.last_actual_timestamp);
  const legacyUpdatedMs = legacyMeta ? Number(legacyMeta.updatedAtMs) || 0 : 0;
  const coordinatorUpdatedAtMs = Math.max(nativeCoordMs, lastActualMs, legacyUpdatedMs, maxCheckedMs);

  if (!unvisited.length) {
    return { status: "completed", stopId: null, arrivedAtMs: 0, coordinatorUpdatedAtMs };
  }

  const firstUnvisited = unvisited[0];
  const hasNativeCols =
    typeof dayObj.live_status === "string" &&
    (dayObj.live_status === "at_home" || dayObj.live_status === "moving");

  // Prefer native Migration 008 columns when authoritative (or newer than legacy tag)
  if (hasNativeCols && (!legacyMeta || nativeCoordMs >= legacyUpdatedMs)) {
    if (dayObj.live_status === "at_home" && dayObj.live_stop_id) {
      const target = unvisited.find((h) => h.id === dayObj.live_stop_id);
      if (target) {
        return {
          status: "at_home",
          stopId: target.id,
          arrivedAtMs: parseIsoMs(dayObj.live_arrived_at) || lastActualMs || nativeCoordMs,
          coordinatorUpdatedAtMs
        };
      }
    }
    return {
      status: "moving",
      stopId: firstUnvisited.id,
      arrivedAtMs: 0,
      coordinatorUpdatedAtMs
    };
  }

  // Pre-008 fallback via non-destructive ward_settings.meeting_point live marker
  if (legacyMeta && legacyMeta.status === "at_home" && legacyMeta.stopId) {
    const target = unvisited.find((h) => h.id === legacyMeta.stopId);
    if (target) {
      return {
        status: "at_home",
        stopId: target.id,
        arrivedAtMs: legacyMeta.arrivedAtMs || legacyMeta.updatedAtMs,
        coordinatorUpdatedAtMs
      };
    }
  }

  return {
    status: "moving",
    stopId: firstUnvisited.id,
    arrivedAtMs: 0,
    coordinatorUpdatedAtMs
  };
}

function formatClockFromMs(ms) {
  if (!ms) return "";
  const d = new Date(ms);
  return minutesToTimeStr(d.getHours() * 60 + d.getMinutes());
}

function updateCoordinatorStatusLine() {
  const dotEl = document.getElementById("coord-sync-dot");
  const textEl = document.getElementById("coord-update-text");
  if (!dotEl || !textEl) return;

  const isOff = document.getElementById("offline-banner")?.classList.contains("visible");
  const days = getDays();
  const activeDay = days.find((d) => d.id === activeDayId) || days[0] || null;
  const houses = activeDay ? getDayHouses(activeDay.id) : [];
  const settings = wardPayload && wardPayload.ward_settings;
  const coordName = String((settings && settings.coordinator_name) || "").trim();
  const byWhoHtml = coordName ? `Coordinator ${escapeHtml(coordName)}` : "coordinator";
  const byWhoText = coordName ? `Coordinator ${coordName}` : "coordinator";
  const liveState = resolveDayLiveState(activeDay, houses, settings);
  const updatedMs = liveState.coordinatorUpdatedAtMs;

  if (isOff) {
    dotEl.className = "coord-sync-dot offline";
    textEl.textContent = updatedMs
      ? `No signal • Last update by ${byWhoText} (${formatClockFromMs(updatedMs)})`
      : "No signal • Showing saved schedule";
    return;
  }

  if (activeSyncPromise) {
    dotEl.className = "coord-sync-dot syncing";
    textEl.textContent = coordName
      ? `Checking for latest update from ${byWhoText}…`
      : "Checking for latest coordinator update…";
    return;
  }

  if (!updatedMs) {
    dotEl.className = "coord-sync-dot live";
    const startLabel = activeDay ? minutesToTimeStr(timeStrToMinutes(activeDay.start_time)) : "";
    textEl.textContent = startLabel
      ? `Schedule ready • Starts at ${startLabel}`
      : "Schedule ready • Waiting for coordinator update";
    return;
  }

  const nowMs = getAdjustedNowMs();
  const diffMs = Math.max(0, nowMs - updatedMs);
  const diffMins = Math.floor(diffMs / 60000);
  const timeStr = formatClockFromMs(updatedMs);

  if (diffMins < 1) {
    dotEl.className = "coord-sync-dot live";
    textEl.innerHTML = `Updated by ${byWhoHtml} • <strong>just now</strong> (${escapeHtml(timeStr)})`;
  } else if (diffMins < 30) {
    dotEl.className = "coord-sync-dot live";
    textEl.innerHTML = `Updated by ${byWhoHtml} • <strong>${diffMins}m ago</strong> (${escapeHtml(timeStr)})`;
  } else if (diffMins < 720) {
    const hrs = Math.floor(diffMins / 60);
    const remM = diffMins % 60;
    const rel = hrs >= 1 ? (remM > 0 ? `${hrs}h ${remM}m ago` : `${hrs}h ago`) : `${diffMins}m ago`;
    const isActivelyCaroling = liveState.status === "at_home" || houses.some((h) => h.visited);
    dotEl.className = isActivelyCaroling ? "coord-sync-dot stale" : "coord-sync-dot live";
    textEl.innerHTML = `Last update by ${byWhoHtml} • <strong>${rel}</strong> (${escapeHtml(timeStr)})`;
  } else {
    dotEl.className = "coord-sync-dot live";
    const dt = new Date(updatedMs);
    const datePart = dt.toLocaleDateString(undefined, { month: "short", day: "numeric" });
    textEl.textContent = `Last update by ${byWhoText} • ${datePart}, ${timeStr}`;
  }
}

function setHeaderRefreshButtonState(state) {
  const btn = document.getElementById("btn-header-refresh");
  const lbl = document.getElementById("header-refresh-label");
  if (!btn || !lbl) return;
  if (headerRefreshFlashTimer) {
    clearTimeout(headerRefreshFlashTimer);
    headerRefreshFlashTimer = null;
  }
  btn.classList.remove("syncing", "updated", "error");
  if (state === "syncing") {
    btn.classList.add("syncing");
    btn.disabled = true;
    btn.setAttribute("aria-busy", "true");
    lbl.textContent = "Syncing…";
  } else if (state === "updated") {
    btn.classList.add("updated");
    btn.disabled = false;
    btn.setAttribute("aria-busy", "false");
    lbl.textContent = "✓ Updated";
    headerRefreshFlashTimer = setTimeout(() => setHeaderRefreshButtonState("idle"), 1900);
  } else if (state === "error") {
    btn.classList.add("error");
    btn.disabled = false;
    btn.setAttribute("aria-busy", "false");
    lbl.textContent = "Retry";
  } else {
    btn.disabled = false;
    btn.setAttribute("aria-busy", "false");
    lbl.textContent = "Refresh";
  }
}

function triggerHeroJustUpdatedGlow() {
  justUpdatedHeroUntilMs = Date.now() + 1400;
  const card = document.querySelector("#hero-spotlight .hero-card");
  if (card) {
    card.classList.remove("hero-just-updated");
    void card.offsetWidth;
    card.classList.add("hero-just-updated");
  }
}

// ---------- Serialized RPC Retry Pipeline & Offline Pending Write Recovery ----------

const NON_RETRYABLE_ERRORS = new Set([
  "INVALID_ADMIN_CODE",
  "INVALID_WARD_CODE",
  "INVALID_WARD",
  "RATE_LIMITED",
  "HOUSE_NOT_FOUND",
  "HOUSE_ALREADY_VISITED",
  "DAY_NOT_FOUND",
  "SEASON_NOT_FOUND",
  "INVALID_ACTION",
  "DUPLICATE_FAMILY_OR_ADDRESS",
  "PGRST202",
  "42883"
]);

function isMissingRpcError(errObj, dataObj) {
  const code = String((errObj && errObj.code) || (dataObj && dataObj.error) || "");
  const msg = String((errObj && errObj.message) || "");
  return (
    code === "PGRST202" ||
    code === "42883" ||
    /could not find the function|function .* does not exist/i.test(msg)
  );
}

async function callRpcWithRetry(rpcName, params, { maxAttempts = 3, timeoutMs = 10000 } = {}) {
  if (!sbClient) {
    return { data: null, error: { code: "OFFLINE", message: "No Supabase client" }, missingRpc: false };
  }
  let lastError = null;
  let lastData = null;
  let activeParams = params;
  let refreshedAdminToken = false;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const rpcPromise = sbClient.rpc(rpcName, activeParams);
      const timeoutPromise = new Promise((_, reject) =>
        setTimeout(() => reject(new Error("RPC_TIMEOUT")), timeoutMs)
      );
      const res = await Promise.race([rpcPromise, timeoutPromise]);
      const data = res ? res.data : null;
      const error = res ? res.error : null;

      if (error) {
        if (isMissingRpcError(error, data)) {
          return { data: null, error, missingRpc: true };
        }
        const errCode = String(error.code || error.message || "");
        if (NON_RETRYABLE_ERRORS.has(errCode)) {
          return { data, error, missingRpc: false };
        }
        lastError = error;
      } else if (data && data.ok === false) {
        const errCode = String(data.error || "");
        // Silently refresh expired 8h HMAC admin_token using saved Coordinator PIN so session stays unlocked
        if (
          errCode === "INVALID_ADMIN_CODE" &&
          !refreshedAdminToken &&
          activeParams &&
          activeParams.p_admin_code &&
          adminSession.unlocked &&
          adminSession.isToken &&
          adminSession.pin &&
          activeParams.p_admin_code === adminSession.code
        ) {
          refreshedAdminToken = true;
          const refreshed = await refreshCoordinatorTokenSilently(activeParams.p_ward_id || activeWardId);
          if (refreshed) {
            activeParams = { ...activeParams, p_admin_code: adminSession.code };
            attempt -= 1;
            continue;
          }
        }
        if (NON_RETRYABLE_ERRORS.has(errCode) || attempt >= maxAttempts) {
          return { data, error: null, missingRpc: false };
        }
        lastData = data;
      } else {
        return { data, error: null, missingRpc: false };
      }
    } catch (ex) {
      lastError = ex;
    }

    if (attempt < maxAttempts) {
      const baseDelay = attempt === 1 ? 700 : 1800;
      const jitter = Math.floor(Math.random() * 400);
      await new Promise((r) => setTimeout(r, baseDelay + jitter));
    }
  }
  return {
    data: lastData,
    error: lastError || { code: "NETWORK_ERROR", message: "Request failed after retries" },
    missingRpc: false
  };
}

function enqueueWrite(fn) {
  const run = async () => {
    activeWriteCount++;
    syncEpoch++;
    try {
      return await fn();
    } finally {
      activeWriteCount = Math.max(0, activeWriteCount - 1);
    }
  };
  const next = writeChain.then(run, run);
  writeChain = next.catch(() => {});
  return next;
}

function savePendingOp(op) {
  try {
    localStorage.setItem(keyPendingOps(activeWardId), JSON.stringify(op));
  } catch (e) {}
}

function loadPendingOp(wardId) {
  try {
    const raw = localStorage.getItem(keyPendingOps(wardId || activeWardId));
    return raw ? JSON.parse(raw) : null;
  } catch (e) {
    return null;
  }
}

function clearPendingOp(wardId) {
  try {
    localStorage.removeItem(keyPendingOps(wardId || activeWardId));
  } catch (e) {}
}

// ---------- Ward Routing & Namespaced Storage ----------

function resolveInitialWard() {
  const params = new URLSearchParams(window.location.search);
  const qWard = (params.get("ward") || "").trim().toUpperCase();
  if (CFG.WARDS[qWard]) {
    localStorage.setItem("carol_active_ward", qWard);
    return qWard;
  }
  const saved = (localStorage.getItem("carol_active_ward") || "").toUpperCase();
  if (CFG.WARDS[saved]) return saved;

  // If user previously unlocked any ward (e.g., opened installed PWA without ?ward=), resume that ward automatically
  const unlockedWard = Object.keys(CFG.WARDS).find((wId) => !!localStorage.getItem(keyUserCode(wId)));
  if (unlockedWard) {
    localStorage.setItem("carol_active_ward", unlockedWard);
    return unlockedWard;
  }
  return "W4";
}

function keyUserCode(wardId) {
  return `carol_user_code_${wardId}`;
}
function keyOfflineRoute(wardId) {
  return `carol_offline_route_${wardId}`;
}
function keyLocalSongs(wardId) {
  return `carol_local_songs_${wardId}`;
}

function loadPrefs() {
  try {
    const raw = localStorage.getItem("carol_ui_prefs");
    if (raw) return JSON.parse(raw);
  } catch (e) {}
  return {
    primaryNavApp: "google",
    largePrint: false,
    lightTheme: false,
    autoWakeLock: true
  };
}
function savePrefs() {
  try {
    localStorage.setItem("carol_ui_prefs", JSON.stringify(prefs));
  } catch (e) {}
}

function initSupabaseClient() {
  const { url, anonKey } = window.getSupabaseCredentials();
  if (url && anonKey && window.supabase && window.supabase.createClient) {
    sbClient = window.supabase.createClient(url, anonKey, {
      auth: { persistSession: false, autoRefreshToken: false }
    });
    return true;
  }
  sbClient = null;
  return false;
}

function switchWard(newWardId) {
  const w = (newWardId || "W4").toUpperCase();
  if (!CFG.WARDS[w]) return;
  activeWardId = w;
  localStorage.setItem("carol_active_ward", w);

  // Update URL cleanly via history.replaceState without reloading
  const url = new URL(window.location.href);
  url.searchParams.set("ward", w);
  window.history.replaceState({}, "", url.toString());

  // Reset ward-scoped runtime state & restore ward coordinator session cleanly
  wardPayload = null;
  activeDayId = null;
  completedExpanded = false;
  searchQuery = "";
  lastSuccessfulSyncMs = 0;
  serverCapabilities.readToken = null;
  serverCapabilities.readTokenWardId = null;
  serverCapabilities.structureHash = null;
  serverCapabilities.latestUpdatedAt = null;
  coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
  restoreCoordinatorSession(w);

  const searchEl = document.getElementById("search-input");
  if (searchEl) searchEl.value = "";
  unsubscribeRealtime();
  bootActiveWard();
}

// ---------- Boot, Lock Screen & Offline Resilience ----------

async function bootActiveWard() {
  // iPhone Safari / PWA resilience: re-hydrate from IndexedDB backup if localStorage was evicted
  await restoreAuthVaultForWard(activeWardId);
  restoreCoordinatorSession(activeWardId);
  applyUiPrefs();
  updateWardHeaderLabels();
  initSupabaseClient();
  startStatusTicker();

  const cachedCode = localStorage.getItem(keyUserCode(activeWardId));
  const cachedRouteRaw = localStorage.getItem(keyOfflineRoute(activeWardId));

  if (!cachedCode) {
    showLockScreen("");
    return;
  }

  // Restore any fresh (<5m) pending coordinator op banner
  const pendingOp = loadPendingOp(activeWardId);
  if (pendingOp && isCoordinatorActive() && Date.now() - (pendingOp.createdAtMs || 0) < 5 * 60 * 1000) {
    coordSaveState = {
      status: "error",
      message: "Previous update didn't finish saving — tap Retry Save.",
      savedAtMs: 0,
      actionLabel: "",
      retryOp: pendingOp
    };
  }

  // If cached route exists, render immediately for instant field startup; otherwise keep lock screen hidden while syncing
  let renderedFromCache = false;
  if (cachedRouteRaw) {
    try {
      const cached = JSON.parse(cachedRouteRaw);
      if (cached && cached.ward_id === activeWardId) {
        wardPayload = cached;
        selectDefaultDay();
        showDashboard();
        renderedFromCache = true;
      }
    } catch (e) {}
  }

  if (!renderedFromCache) {
    document.getElementById("lock-screen-view").style.display = "none";
    document.getElementById("dashboard-view").style.display = "block";
    document.getElementById("unlocked-header-stats").style.display = "block";
    const heroEl = document.getElementById("hero-spotlight");
    if (heroEl) {
      heroEl.innerHTML = `<section class="hero-card"><div class="hero-family">Loading ${escapeHtml(CFG.WARDS[activeWardId].short)} schedule...</div><div class="hero-address">Syncing live route from St. Mary's Carol server.</div></section>`;
    }
  }

  await syncLiveStateSmart({ silent: true, forceFull: true });
  verifyRestoredCoordinatorSession();
}

function applyLightweightLiveDelta(liveData) {
  if (!wardPayload || !liveData) return false;
  if (Array.isArray(liveData.days) && Array.isArray(wardPayload.carol_days)) {
    const byDayId = new Map(liveData.days.map((d) => [d.id, d]));
    wardPayload.carol_days.forEach((d) => {
      const upd = byDayId.get(d.id);
      if (!upd) return;
      d.live_status = upd.live_status;
      d.live_stop_id = upd.live_stop_id;
      d.live_arrived_at = upd.live_arrived_at;
      d.current_stop_index = upd.current_stop_index;
      d.start_time = upd.start_time;
      d.last_actual_timestamp = upd.last_actual_timestamp;
      d.coordinator_updated_at = upd.coordinator_updated_at;
    });
  }
  if (Array.isArray(liveData.house_progress) && Array.isArray(wardPayload.ward_houses)) {
    const byHouseId = new Map(liveData.house_progress.map((h) => [h.id, h]));
    if (byHouseId.size !== wardPayload.ward_houses.length) {
      return false; // House count changed — request full payload
    }
    for (const h of wardPayload.ward_houses) {
      const upd = byHouseId.get(h.id);
      if (!upd) return false; // House UUID mismatch — request full payload
      h.carol_day_id = upd.carol_day_id;
      h.stop_order = upd.stop_order;
      h.visited = !!upd.visited;
      h.checked_in_at = upd.checked_in_at || null;
    }
  }
  if (!wardPayload.ward_settings) wardPayload.ward_settings = {};
  if (typeof liveData.instructions_banner === "string") {
    wardPayload.ward_settings.instructions_banner = liveData.instructions_banner;
  }
  if (typeof liveData.meeting_point === "string") {
    wardPayload.ward_settings.meeting_point = liveData.meeting_point;
  }
  return true;
}

async function syncLiveStateSmart({ silent = true, manual = false, forceFull = false } = {}) {
  const cachedCode = localStorage.getItem(keyUserCode(activeWardId));
  if (!cachedCode) return false;

  if (!sbClient) {
    setOfflineBanner(true);
    if (!wardPayload) showLockScreen("Connect Supabase in ⚙️ Settings to unlock this ward.");
    if (manual) setHeaderRefreshButtonState("error");
    return false;
  }

  // Coalesce concurrent sync requests into a single in-flight promise
  if (activeSyncPromise) {
    return activeSyncPromise;
  }

  const targetWard = activeWardId;
  const startEpoch = syncEpoch;

  const task = (async () => {
    if (manual) setHeaderRefreshButtonState("syncing");
    updateCoordinatorStatusLine();

    try {
      const canUseLightweight =
        !forceFull &&
        !!wardPayload &&
        serverCapabilities.hasMigration008 !== false &&
        serverCapabilities.readTokenWardId === targetWard &&
        !!serverCapabilities.readToken;

      if (canUseLightweight) {
        const { data: liveData, error: liveErr, missingRpc } = await callRpcWithRetry(
          "get_ward_live_state",
          {
            p_ward_id: targetWard,
            p_user_code: cachedCode,
            p_read_token: serverCapabilities.readToken,
            p_known_structure_hash: serverCapabilities.structureHash,
            p_since: manual ? null : serverCapabilities.latestUpdatedAt
          },
          { maxAttempts: 2, timeoutMs: 8000 }
        );

        if (missingRpc) {
          serverCapabilities.hasMigration008 = false;
        } else if (!liveErr && liveData && liveData.ok) {
          if (activeWardId !== targetWard || activeWriteCount > 0 || startEpoch !== syncEpoch) {
            return true; // Discard stale sync if a local Coordinator write happened in-flight
          }
          serverCapabilities.hasMigration008 = true;
          updateServerClockOffset(liveData.server_now);
          if (liveData.read_token) {
            serverCapabilities.readToken = liveData.read_token;
            serverCapabilities.readTokenWardId = targetWard;
          }
          setOfflineBanner(false);
          lastSyncedAt = new Date();
          lastSuccessfulSyncMs = Date.now();

          if (liveData.unchanged) {
            ensureRealtimeSubscribed();
            scheduleSafetyPoll();
            updateCoordinatorStatusLine();
            if (manual) {
              setHeaderRefreshButtonState("updated");
              showToast("Up to date with coordinator!");
            }
            return true;
          }

          if (!liveData.structure_changed && applyLightweightLiveDelta(liveData)) {
            serverCapabilities.structureHash = liveData.structure_hash || serverCapabilities.structureHash;
            serverCapabilities.latestUpdatedAt = liveData.latest_updated_at || serverCapabilities.latestUpdatedAt;
            localStorage.setItem(keyOfflineRoute(targetWard), JSON.stringify(wardPayload));
            selectDefaultDay();
            showDashboard();
            ensureRealtimeSubscribed();
            scheduleSafetyPoll();
            if (manual) {
              setHeaderRefreshButtonState("updated");
              showToast(`Updated ${CFG.WARDS[targetWard].short} live schedule`);
            }
            return true;
          }
          // Otherwise structure changed -> fall through to full get_ward_carol_data sync
        } else if (!liveErr && liveData && liveData.error === "INVALID_WARD_CODE") {
          localStorage.removeItem(keyUserCode(targetWard));
          authVaultDelete(keyUserCode(targetWard));
          localStorage.removeItem(keyOfflineRoute(targetWard));
          wardPayload = null;
          unsubscribeRealtime();
          showLockScreen("Your Ward Access Code was updated by the Ward Admin. Please enter the new code.");
          return false;
        }
      }

      // Full sync via get_ward_carol_data (initial load, Pre-008 mode, or structure changed)
      const { data, error } = await callRpcWithRetry(
        "get_ward_carol_data",
        { p_ward_id: targetWard, p_user_code: cachedCode },
        { maxAttempts: manual ? 2 : 1, timeoutMs: 10000 }
      );

      if (error) throw error;
      if (activeWardId !== targetWard || activeWriteCount > 0 || startEpoch !== syncEpoch) {
        return true; // Discard stale response if ward switched or coordinator write began
      }

      if (!data || !data.ok) {
        const errCode = data ? data.error : "UNKNOWN_ERROR";
        if (errCode === "INVALID_WARD_CODE") {
          localStorage.removeItem(keyUserCode(targetWard));
          authVaultDelete(keyUserCode(targetWard));
          localStorage.removeItem(keyOfflineRoute(targetWard));
          wardPayload = null;
          unsubscribeRealtime();
          showLockScreen("Your Ward Access Code was updated by the Ward Admin. Please enter the new code.");
          return false;
        }
        if (errCode === "RATE_LIMITED") {
          // Red Team D5: Never kick an already-unlocked parishioner to the Lock Screen on transient rate limit!
          if (!wardPayload) {
            showLockScreen("Too many attempts. Please wait 15 minutes and try again.");
          } else if (manual) {
            setHeaderRefreshButtonState("error");
            showToast("Server busy — showing latest saved schedule. Try again shortly.");
          }
          return false;
        }
        throw new Error(errCode);
      }

      if (data.schema_version >= 8) {
        serverCapabilities.hasMigration008 = true;
        updateServerClockOffset(data.server_now);
        if (data.read_token) {
          serverCapabilities.readToken = data.read_token;
          serverCapabilities.readTokenWardId = targetWard;
        }
        serverCapabilities.structureHash = null;
        serverCapabilities.latestUpdatedAt = null;
      } else if (serverCapabilities.hasMigration008 === null) {
        serverCapabilities.hasMigration008 = false;
      }

      setOfflineBanner(false);
      lastSyncedAt = new Date();
      lastSuccessfulSyncMs = Date.now();
      wardPayload = data;
      localStorage.setItem(keyOfflineRoute(targetWard), JSON.stringify(data));
      selectDefaultDay();
      showDashboard();
      ensureRealtimeSubscribed();
      scheduleSafetyPoll();
      expirePinnedBannerIfNeeded();
      if (manual) {
        setHeaderRefreshButtonState("updated");
        showToast(`Updated ${CFG.WARDS[targetWard].short} live schedule`);
      } else if (!silent) {
        showToast(`Synced ${CFG.WARDS[targetWard].short} live schedule`);
      }
      return true;
    } catch (err) {
      // Offline or flaky signal: NEVER kick a returning user with a saved code back to the Lock Screen
      setOfflineBanner(true);
      if (manual) setHeaderRefreshButtonState("error");
      if (wardPayload) {
        updateCoordinatorStatusLine();
        if (manual || !silent) showToast("No signal — showing saved schedule");
      } else {
        document.getElementById("lock-screen-view").style.display = "none";
        document.getElementById("dashboard-view").style.display = "block";
        const heroEl = document.getElementById("hero-spotlight");
        if (heroEl) {
          heroEl.innerHTML = `<section class="hero-card"><div class="hero-family">📡 Unable to reach server</div><div class="hero-address">Your Ward Access Code is saved. Check your internet connection and tap Try Again above.</div></section>`;
        }
      }
      return false;
    } finally {
      activeSyncPromise = null;
      updateCoordinatorStatusLine();
    }
  })();

  activeSyncPromise = task;
  return task;
}

async function syncActiveWardOnline(silent = false) {
  return syncLiveStateSmart({ silent, manual: false, forceFull: true });
}

async function handleManualRefresh() {
  if (activeSyncPromise) return;
  await syncLiveStateSmart({ silent: false, manual: true, forceFull: false });
}

async function handleUnlockSubmit(e) {
  e.preventDefault();
  const input = document.getElementById("ward-code-input");
  const errEl = document.getElementById("lock-error");
  const btn = document.getElementById("btn-unlock-submit");
  const code = (input.value || "").trim();

  if (!code) {
    errEl.textContent = "Please enter your Ward Access Code.";
    return;
  }
  if (!initSupabaseClient()) {
    errEl.textContent = "Please connect Supabase in ⚙️ Settings first.";
    return;
  }

  btn.disabled = true;
  btn.textContent = "Verifying...";
  errEl.textContent = "";

  try {
    const { data, error } = await sbClient.rpc("get_ward_carol_data", {
      p_ward_id: activeWardId,
      p_user_code: code
    });
    if (error) throw error;

    if (!data || !data.ok) {
      errEl.textContent =
        data && data.error === "RATE_LIMITED"
          ? "Too many invalid tries. Please wait 15 minutes."
          : "Invalid Ward Access Code. Please check with your Ward Coordinator.";
      return;
    }

    if (data.schema_version >= 8) {
      serverCapabilities.hasMigration008 = true;
      updateServerClockOffset(data.server_now);
      if (data.read_token) {
        serverCapabilities.readToken = data.read_token;
        serverCapabilities.readTokenWardId = activeWardId;
      }
    }
    localStorage.setItem("carol_active_ward", activeWardId);
    localStorage.setItem(keyUserCode(activeWardId), code);
    authVaultPut(keyUserCode(activeWardId), code);
    requestPersistentStorageOnce();
    localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(data));
    input.value = "";
    wardPayload = data;
    lastSyncedAt = new Date();
    lastSuccessfulSyncMs = Date.now();
    setOfflineBanner(false);
    selectDefaultDay();
    showDashboard();
    ensureRealtimeSubscribed();
    scheduleSafetyPoll();
    showToast(`Unlocked ${CFG.WARDS[activeWardId].full}!`);
  } catch (err) {
    errEl.textContent = "Connection error. Check Supabase URL/Key or internet.";
  } finally {
    btn.disabled = false;
    btn.textContent = "🔓 Unlock Ward Schedule";
  }
}

function lockCurrentWard() {
  localStorage.removeItem(keyUserCode(activeWardId));
  authVaultDelete(keyUserCode(activeWardId));
  localStorage.removeItem(keyOfflineRoute(activeWardId));
  clearCoordinatorSession(activeWardId);
  wardPayload = null;
  serverCapabilities.readToken = null;
  serverCapabilities.readTokenWardId = null;
  unsubscribeRealtime();
  if (safetyPollTimer) {
    clearTimeout(safetyPollTimer);
    safetyPollTimer = null;
  }
  closeModal("settings-modal");
  closeModal("admin-modal");
  showLockScreen("");
  showToast(`${CFG.WARDS[activeWardId].short} locked`);
}

function showLockScreen(msg) {
  document.getElementById("lock-screen-view").style.display = "block";
  document.getElementById("dashboard-view").style.display = "none";
  document.getElementById("unlocked-header-stats").style.display = "none";
  document.getElementById("ward-instructions-banner").classList.remove("visible");
  schedulePinnedBannerExpiry(null);
  document.getElementById("lock-error").textContent = msg || "";
  setOfflineBanner(false);
  updateWardHeaderLabels();
}

function showDashboard() {
  document.getElementById("lock-screen-view").style.display = "none";
  document.getElementById("dashboard-view").style.display = "block";
  document.getElementById("unlocked-header-stats").style.display = "block";
  acquireWakeLockIfEnabled();
  render();
  if (pendingFullscreenMapOnLoad && lastMapRenderArgs && (lastMapRenderArgs.computed || []).length >= 2) {
    pendingFullscreenMapOnLoad = false;
    openRouteMapFullscreen(true);
  }
}

function setOfflineBanner(isOffline) {
  const el = document.getElementById("offline-banner");
  if (el) el.classList.toggle("visible", !!isOffline);
}

// ---------- PII-Free Supabase Realtime Sync & Thundering-Herd Protection ----------

function applyIncomingLiveDelta(p) {
  if (!wardPayload || !p || !p.carol_day_id) return false;
  const day = (wardPayload.carol_days || []).find((d) => d.id === p.carol_day_id);
  if (!day) return false;

  // Validate referenced house IDs exist in current wardPayload before applying visual delta
  const houses = wardPayload.ward_houses || [];
  const hasStop = (id) => !id || houses.some((h) => h.id === id && h.carol_day_id === p.carol_day_id);
  if (!hasStop(p.live_stop_id) || !hasStop(p.visited_house_id) || !hasStop(p.unvisited_house_id)) {
    return false;
  }

  const tsIso = p.coordinator_updated_at || p.actual_timestamp || new Date().toISOString();
  const tsMs = parseIsoMs(tsIso) || Date.now();

  if (p.visited_house_id) {
    const vh = houses.find((h) => h.id === p.visited_house_id);
    if (vh) {
      vh.visited = true;
      vh.checked_in_at = vh.checked_in_at || tsIso;
    }
  }
  if (p.unvisited_house_id) {
    const uh = houses.find((h) => h.id === p.unvisited_house_id);
    if (uh) {
      uh.visited = false;
      uh.checked_in_at = null;
    }
  }

  if (p.live_status === "at_home" || p.live_status === "moving") {
    day.live_status = p.live_status;
    day.live_stop_id = p.live_stop_id || null;
    day.live_arrived_at = p.live_status === "at_home" ? (p.live_arrived_at || tsIso) : null;
  }
  if (typeof p.current_stop_index === "number") {
    day.current_stop_index = p.current_stop_index;
  }
  day.last_actual_timestamp = p.actual_timestamp || tsIso;
  day.coordinator_updated_at = tsIso;

  // Keep Pre-008 fallback metadata consistent locally until DB reconciliation finishes
  if (wardPayload.ward_settings && (p.live_status === "at_home" || p.live_status === "moving")) {
    wardPayload.ward_settings.meeting_point = encodeMeetingPointWithLiveMeta(
      wardPayload.ward_settings.meeting_point,
      {
        dayId: p.carol_day_id,
        status: p.live_status,
        stopId: p.live_stop_id || "",
        arrivedAtMs: p.live_status === "at_home" ? (parseIsoMs(p.live_arrived_at) || tsMs) : 0,
        updatedAtMs: tsMs
      }
    );
  }

  localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
  render();
  triggerHeroJustUpdatedGlow();
  return true;
}

function scheduleJitteredReconcile(forceFull = false) {
  if (broadcastReconcileTimer) return; // Already coalesced
  const now = Date.now();
  const minGapMs = 5000;
  const elapsed = now - lastBroadcastReconcileAtMs;
  const isPost008 = serverCapabilities.hasMigration008 === true;
  const jitterMs = isPost008
    ? 1500 + Math.floor(Math.random() * 4500) // 1.5s–6s (lightweight zero-bcrypt RPC)
    : 2000 + Math.floor(Math.random() * 6000); // 2s–8s (full RPC thundering-herd guard)
  const delayMs = Math.max(jitterMs, Math.max(0, minGapMs - elapsed));

  broadcastReconcileTimer = setTimeout(() => {
    broadcastReconcileTimer = null;
    lastBroadcastReconcileAtMs = Date.now();
    if (document.visibilityState === "visible" && activeWriteCount === 0) {
      syncLiveStateSmart({ silent: true, manual: false, forceFull });
    }
  }, delayMs);
}

function scheduleRealtimeReconnect() {
  if (realtimeReconnectTimer || !sbClient || !wardPayload) return;
  const delays = [1500, 3000, 6000, 12000, 30000];
  const base = delays[Math.min(realtimeRetryAttempt, delays.length - 1)];
  const delay = base + Math.floor(Math.random() * 600);
  realtimeRetryAttempt++;
  realtimeReconnectTimer = setTimeout(() => {
    realtimeReconnectTimer = null;
    if (document.visibilityState === "visible" && wardPayload) {
      ensureRealtimeSubscribed(true);
    }
  }, delay);
}

function ensureRealtimeSubscribed(forceReconnect = false) {
  if (!sbClient || !wardPayload) return;
  if (
    !forceReconnect &&
    realtimeChannel &&
    realtimeChannelWardId === activeWardId &&
    (realtimeState === "SUBSCRIBED" || realtimeState === "JOINING")
  ) {
    return; // Healthy channel already attached — NEVER tear it down on sync!
  }
  unsubscribeRealtime();
  const subWard = activeWardId;
  realtimeChannelWardId = subWard;
  realtimeState = "JOINING";

  realtimeChannel = sbClient
    .channel(`carol-live-${subWard}`)
    .on("broadcast", { event: "eta_shift" }, (payload) => {
      // Strictly PII-free payload: IDs, status enum, stop index, ISO timestamps, sender_id
      const p = payload && payload.payload;
      if (!p || p.ward_id !== activeWardId) return;
      if (p.sender_id && p.sender_id === CLIENT_INSTANCE_ID) return;
      if (activeWriteCount > 0) return;

      const applied = p.v >= 2 ? applyIncomingLiveDelta(p) : false;
      scheduleJitteredReconcile(!applied && !!p.structure_changed);
    })
    .on("broadcast", { event: "broadcast_alert" }, (payload) => {
      const p = payload && payload.payload;
      if (!p || p.ward_id !== activeWardId) return;
      if (p.sender_id && p.sender_id === CLIENT_INSTANCE_ID) return;
      if (p.clear_banner) {
        if (wardPayload && wardPayload.ward_settings) {
          wardPayload.ward_settings.instructions_banner = "";
          localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
        }
        render();
        return;
      }
      if (!p.message) return;
      showLiveBroadcastPopup(p.message, p.sent_at);
      if (p.pinned && wardPayload && wardPayload.ward_settings) {
        wardPayload.ward_settings.instructions_banner = encodePinnedBanner(p.message, p.expires_at || null);
        localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
        render();
      }
    })
    .on("broadcast", { event: "songs_updated" }, (payload) => {
      const p = payload && payload.payload;
      if (!p || p.ward_id !== activeWardId) return;
      if (p.sender_id && p.sender_id === CLIENT_INSTANCE_ID) return;
      const jitter = 1200 + Math.floor(Math.random() * 3500);
      setTimeout(async () => {
        if (activeWardId !== subWard) return;
        await syncLiveStateSmart({ silent: true, forceFull: true });
        if (document.getElementById("songbook-modal").classList.contains("open")) {
          renderCurrentSongbook();
        }
        showToast("🎵 Ward Songbook updated!");
      }, jitter);
    })
    .on("broadcast", { event: "song_submitted" }, (payload) => {
      const p = payload && payload.payload;
      if (!p || p.ward_id !== activeWardId) return;
      if (isCoordinatorActive()) {
        loadPendingSongs();
        showToast(`🎵 New song pending approval: "${p.title || "Song"}"`);
      }
    })
    .subscribe((status) => {
      if (realtimeChannelWardId !== subWard) return;
      if (status === "SUBSCRIBED") {
        realtimeState = "SUBSCRIBED";
        realtimeRetryAttempt = 0;
        scheduleSafetyPoll();
      } else if (status === "CLOSED" || status === "CHANNEL_ERROR" || status === "TIMED_OUT") {
        realtimeState = status === "CLOSED" ? "CLOSED" : "ERROR";
        scheduleRealtimeReconnect();
        scheduleSafetyPoll();
      }
    });
}

function subscribeRealtime() {
  ensureRealtimeSubscribed(false);
}

function unsubscribeRealtime() {
  if (realtimeReconnectTimer) {
    clearTimeout(realtimeReconnectTimer);
    realtimeReconnectTimer = null;
  }
  if (broadcastReconcileTimer) {
    clearTimeout(broadcastReconcileTimer);
    broadcastReconcileTimer = null;
  }
  if (realtimeChannel && sbClient) {
    try {
      sbClient.removeChannel(realtimeChannel);
    } catch (e) {}
  }
  realtimeChannel = null;
  realtimeChannelWardId = null;
  realtimeState = "IDLE";
}

function broadcastPiiFreeEtaShift(carolDayId, currentStopIndex, actualTimestamp, extra = {}) {
  if (!isCoordinatorActive() || !realtimeChannel || realtimeState !== "SUBSCRIBED") return;
  const ts = actualTimestamp || new Date().toISOString();
  // Strictly PII-free payload: ZERO family names, addresses, phones, notes, or PINs
  const payload = {
    v: 2,
    sender_id: CLIENT_INSTANCE_ID,
    ward_id: activeWardId,
    carol_day_id: carolDayId,
    current_stop_index: typeof currentStopIndex === "number" ? currentStopIndex : 0,
    actual_timestamp: ts,
    coordinator_updated_at: extra.coordinator_updated_at || ts
  };
  if (extra.live_status === "at_home" || extra.live_status === "moving") {
    payload.live_status = extra.live_status;
  }
  if (extra.live_stop_id !== undefined) payload.live_stop_id = extra.live_stop_id;
  if (extra.live_arrived_at !== undefined) payload.live_arrived_at = extra.live_arrived_at;
  if (extra.visited_house_id) payload.visited_house_id = extra.visited_house_id;
  if (extra.unvisited_house_id) payload.unvisited_house_id = extra.unvisited_house_id;
  if (extra.structure_changed) payload.structure_changed = true;

  try {
    realtimeChannel.send({
      type: "broadcast",
      event: "eta_shift",
      payload
    });
  } catch (e) {}
}

function scheduleSafetyPoll() {
  if (safetyPollTimer) {
    clearTimeout(safetyPollTimer);
    safetyPollTimer = null;
  }
  if (!wardPayload || document.visibilityState !== "visible") return;
  const degraded = realtimeState !== "SUBSCRIBED";
  const isPost008 = serverCapabilities.hasMigration008 === true;
  const minMs = degraded ? 25000 : isPost008 ? 75000 : 90000;
  const spanMs = degraded ? 10000 : isPost008 ? 25000 : 30000;
  const nextMs = minMs + Math.floor(Math.random() * spanMs);

  safetyPollTimer = setTimeout(async () => {
    safetyPollTimer = null;
    if (document.visibilityState === "visible" && wardPayload && activeWriteCount === 0) {
      await syncLiveStateSmart({ silent: true, manual: false, forceFull: false });
    }
    scheduleSafetyPoll();
  }, nextMs);
}

function startStatusTicker() {
  if (statusTickerId) return;
  // Lightweight 30s ticker updates #coord-update-line; every 60s (2nd tick) refreshes live ETAs ONLY if overtime/transit shifted them
  statusTickerId = setInterval(() => {
    statusTickerTick += 1;
    if (document.visibilityState !== "visible" || !wardPayload) return;
    updateCoordinatorStatusLine();
    if (statusTickerTick % 2 !== 0) return;
    if (activeWriteCount > 0) return;
    if (document.querySelector(".modal-backdrop.open")) return;
    const ae = document.activeElement;
    if (ae && /^(INPUT|TEXTAREA|SELECT)$/i.test(ae.tagName)) return;
    const activeDay = getDays().find((d) => d.id === activeDayId);
    if (!activeDay) return;
    const sched = calculateSchedule(activeDay, getDayHouses(activeDay.id), { live: true });
    if (!sched.isLiveAnchored) return;
    const liveState = resolveDayLiveState(activeDay, sched.computed, wardPayload.ward_settings);
    const upcoming = sched.computed.filter((s) => !s.visited);
    const cur = (liveState.stopId ? upcoming.find((s) => s.id === liveState.stopId) : null) || upcoming[0] || null;
    const fin = sched.computed[sched.computed.length - 1] || null;
    const nextSig = `${activeDay.id}|${cur ? `${cur.arrivalMins}:${cur.departureMins}` : ""}|${fin ? fin.arrivalMins : ""}`;
    if (nextSig !== lastRenderedLiveEtaSig) {
      render();
    }
  }, 30000);
}

// ---------- Screen Wake Lock & Mobile Foreground Auto-Refresh ----------

async function acquireWakeLockIfEnabled() {
  if (!prefs.autoWakeLock || !("wakeLock" in navigator) || wakeLockSentinel) return;
  try {
    wakeLockSentinel = await navigator.wakeLock.request("screen");
    wakeLockSentinel.addEventListener("release", () => {
      wakeLockSentinel = null;
    });
  } catch (e) {}
}

function releaseWakeLock() {
  if (wakeLockSentinel) {
    wakeLockSentinel.release().catch(() => {});
    wakeLockSentinel = null;
  }
}

function handleAppForegroundResume() {
  if (!wardPayload) return;
  acquireWakeLockIfEnabled();
  ensureRealtimeSubscribed(false);
  updateCoordinatorStatusLine();
  scheduleSafetyPoll();
  if (Date.now() - lastSuccessfulSyncMs >= 10000 && activeWriteCount === 0) {
    syncLiveStateSmart({ silent: true, manual: false, forceFull: false });
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "hidden") {
    releaseWakeLock();
    if (safetyPollTimer) {
      clearTimeout(safetyPollTimer);
      safetyPollTimer = null;
    }
  } else {
    handleAppForegroundResume();
  }
});

window.addEventListener("pageshow", (ev) => {
  if (ev.persisted) {
    handleAppForegroundResume();
  }
});

window.addEventListener("online", () => {
  if (!wardPayload) return;
  setOfflineBanner(false);
  ensureRealtimeSubscribed(true);
  if (isCoordinatorActive() && coordSaveState.status === "error" && coordSaveState.retryOp) {
    const age = Date.now() - (coordSaveState.retryOp.createdAtMs || 0);
    if (age < 5 * 60 * 1000) {
      retryPendingCoordinatorOp();
      return;
    }
  }
  syncLiveStateSmart({ silent: true, manual: false, forceFull: false });
});

window.addEventListener("offline", () => {
  if (wardPayload) {
    setOfflineBanner(true);
    updateCoordinatorStatusLine();
  }
});

// ---------- Theme & Display Preferences ----------

function applyUiPrefs() {
  document.documentElement.classList.toggle("large-print", !!prefs.largePrint);
  document.documentElement.classList.toggle("light-theme", !!prefs.lightTheme);
  const themeMeta = document.querySelector('meta[name="theme-color"]');
  if (themeMeta) themeMeta.setAttribute("content", prefs.lightTheme ? "#EDF3F8" : "#071A14");

  const lpBtn = document.getElementById("btn-large-print");
  if (lpBtn) lpBtn.classList.toggle("active-toggle", !!prefs.largePrint);

  const themeBtn = document.getElementById("btn-theme");
  if (themeBtn) themeBtn.textContent = prefs.lightTheme ? "☀️" : "🌙";

  const isAdmin = isCoordinatorActive();
  const adminBtn = document.getElementById("btn-admin-open");
  if (adminBtn) {
    adminBtn.classList.toggle("admin-unlocked", isAdmin);
    adminBtn.textContent = isAdmin ? "🔓" : "🔒";
    adminBtn.title = isAdmin ? "Coordinator Mode Unlocked — Tap to Lock" : "Unlock Coordinator Mode";
    adminBtn.setAttribute("aria-label", adminBtn.title);
  }

  const roleBar = document.getElementById("role-mode-bar");
  if (roleBar) {
    roleBar.style.display = isAdmin ? "flex" : "none";
  }

  // Strict Role-Gating of Live Controls Bar
  const shiftBtn = document.getElementById("btn-shift-now");
  const bcBtn = document.getElementById("btn-broadcast-live");
  const addBtn = document.getElementById("btn-add-house-live");
  const fullBtn = document.getElementById("btn-copy-full-day");
  const controlsBar = document.getElementById("live-controls-bar");
  if (shiftBtn) shiftBtn.style.display = isAdmin ? "flex" : "none";
  if (bcBtn) bcBtn.style.display = isAdmin ? "flex" : "none";
  if (addBtn) addBtn.style.display = isAdmin ? "flex" : "none";
  if (fullBtn) fullBtn.style.display = isAdmin ? "none" : "flex";
  if (controlsBar) controlsBar.classList.toggle("member-controls", !isAdmin);

  const mapAddBtn = document.getElementById("btn-map-add-house");
  if (mapAddBtn) mapAddBtn.style.display = isAdmin ? "grid" : "none";

  updateCoordinatorStatusLine();
}

function toggleLargePrint() {
  prefs.largePrint = !prefs.largePrint;
  savePrefs();
  applyUiPrefs();
  showToast(prefs.largePrint ? "Large Print Mode ON" : "Standard Print Size");
}

function toggleTheme() {
  prefs.lightTheme = !prefs.lightTheme;
  savePrefs();
  applyUiPrefs();
  if (wardPayload) render();
  showToast(prefs.lightTheme ? "Daytime Snow Theme ON ☀️" : "Midnight Evergreen Night Theme 🌙");
}

function updateWardHeaderLabels() {
  const w = CFG.WARDS[activeWardId];
  const sel = document.getElementById("ward-switcher");
  if (sel) sel.value = activeWardId;
  const lockSel = document.getElementById("lock-ward-select");
  if (lockSel) {
    if (!lockSel.options.length) {
      lockSel.innerHTML = Object.values(CFG.WARDS)
        .map((ward) => `<option value="${ward.id}">${escapeHtml(ward.full)}</option>`)
        .join("");
    }
    lockSel.value = activeWardId;
  }
  document.getElementById("header-ward-title").textContent = w.full;
  document.getElementById("lock-ward-badge").textContent = w.full;
  document.getElementById("footer-ward-title").textContent = `⛪ ${CFG.churchName} • ${w.full}`;
  document.title = `${w.full} • St. Mary's Carol`;
}

// ---------- Active Day Selection & Schedule Math ----------

function getDays() {
  const list = (wardPayload && wardPayload.carol_days) || [];
  const dayRank = (d) => {
    const m = String(d.label || "").match(/\bday\s*(\d+)/i);
    if (m) return parseInt(m[1], 10);
    const n = Number(d.day_number);
    return Number.isFinite(n) && n > 0 ? n : 999;
  };
  return [...list].sort((a, b) => {
    const rDiff = dayRank(a) - dayRank(b);
    if (rDiff !== 0) return rDiff;
    const da = String(a.carol_date || "9999-99-99");
    const db = String(b.carol_date || "9999-99-99");
    if (da !== db) return da.localeCompare(db);
    return String(a.label || "").localeCompare(String(b.label || ""));
  });
}

function getDayHouses(dayId) {
  const all = (wardPayload && wardPayload.ward_houses) || [];
  return all
    .filter((h) => h.carol_day_id === dayId)
    .sort((a, b) => (a.stop_order || 0) - (b.stop_order || 0));
}

function getLocalDateIso() {
  const d = new Date();
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
}

function selectDefaultDay() {
  const days = getDays();
  if (!days.length) {
    activeDayId = null;
    return;
  }
  if (activeDayId && days.some((d) => d.id === activeDayId)) return;

  const settings = wardPayload && wardPayload.ward_settings;
  const nowMs = getAdjustedNowMs();
  const fourteenHrsMs = 14 * 60 * 60 * 1000;

  // 1. Prefer any day where Santa is actively dancing at a home right now
  const dancingDay = days.find((d) => {
    const st = resolveDayLiveState(d, getDayHouses(d.id), settings);
    return st.status === "at_home";
  });
  if (dancingDay) {
    activeDayId = dancingDay.id;
    return;
  }

  // 2. Prefer an in-progress day (0 < visited < total) recently updated by Coordinator
  const inProgressDay = days.find((d) => {
    const hs = getDayHouses(d.id);
    if (!hs.length) return false;
    const done = hs.filter((h) => h.visited).length;
    if (done <= 0 || done >= hs.length) return false;
    const st = resolveDayLiveState(d, hs, settings);
    return st.coordinatorUpdatedAtMs > 0 && nowMs - st.coordinatorUpdatedAtMs < fourteenHrsMs;
  });
  if (inProgressDay) {
    activeDayId = inProgressDay.id;
    return;
  }

  // 3. Use local calendar date (never UTC, which flips Day 1 -> Day 2 at 7:00 PM EST!)
  const todayIso = getLocalDateIso();
  const exactToday = days.find((d) => d.carol_date === todayIso);
  if (exactToday) {
    activeDayId = exactToday.id;
    return;
  }
  const upcoming = days.find((d) => d.carol_date && d.carol_date > todayIso);
  activeDayId = upcoming ? upcoming.id : days[0].id;
}

function switchDay(dayId) {
  activeDayId = dayId;
  completedExpanded = false;
  searchQuery = "";
  const searchEl = document.getElementById("search-input");
  if (searchEl) searchEl.value = "";
  document.getElementById("search-clear").classList.remove("visible");
  const pinBar = document.getElementById("map-pin-bar");
  if (pinBar) pinBar.classList.remove("visible");
  render();
}

function timeStrToMinutes(hhmm) {
  const [h, m] = (hhmm || "14:00").split(":").map(Number);
  return h * 60 + (m || 0);
}

function minutesToTimeStr(totalMins) {
  const wrapped = ((Math.round(totalMins) % 1440) + 1440) % 1440;
  const h24 = Math.floor(wrapped / 60);
  const m = wrapped % 60;
  const period = h24 >= 12 ? "PM" : "AM";
  const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
  return `${h12}:${String(m).padStart(2, "0")} ${period}`;
}

function formatDriveDuration(totalMins) {
  const m = Math.max(0, Math.round(Number(totalMins) || 0));
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60);
  const rem = m % 60;
  return rem > 0 ? `${h}h ${rem}m` : `${h}h`;
}

function isEndStop(s) {
  return Boolean(s && (s.isLast || s.stop_role === "END"));
}

const SVG_ICO_CAR = `<svg class="pill-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M5 17h14M6 17l-1-5 2.5-5h9L19 12l-1 5"/><circle cx="7.5" cy="17" r="1.6" fill="currentColor"/><circle cx="16.5" cy="17" r="1.6" fill="currentColor"/></svg>`;
const SVG_ICO_WALK = `<svg class="pill-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="13" cy="4.5" r="2"/><path d="M9.5 21l2.2-6.5 3.3 2.3V21M10 11.5l2.5-2.5 2.5 2.5 2.5 1"/></svg>`;
const SVG_ICO_GROUP = `<svg class="pill-ico" width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M16 20v-1.5a3.5 3.5 0 0 0-3.5-3.5h-5A3.5 3.5 0 0 0 4 18.5V20"/><circle cx="10" cy="8.5" r="3"/><path d="M20 20v-1.5a3.5 3.5 0 0 0-2.5-3.35"/><path d="M15.5 5.65a3 3 0 0 1 0 5.7"/></svg>`;
const SVG_ICO_HOUSE = `<svg class="pill-ico" width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M3 10.5L12 3l9 7.5"/><path d="M5.5 9.5V20h13V9.5"/></svg>`;

function parseBufferMins(val, fallback = 6) {
  if (val === null || val === undefined || val === "") return fallback;
  const n = Number(val);
  return Number.isFinite(n) && n >= 0 ? Math.min(60, Math.round(n)) : fallback;
}

function getDayBufferMins(dayObj) {
  if (dayObj && dayObj.drive_buffer_mins !== null && dayObj.drive_buffer_mins !== undefined) {
    return parseBufferMins(dayObj.drive_buffer_mins, 6);
  }
  const settings = (wardPayload && wardPayload.ward_settings) || {};
  return parseBufferMins(settings.drive_buffer_mins, 6);
}

function isSameLocalDate(aMs, bMs) {
  if (!aMs || !bMs) return false;
  const a = new Date(aMs), b = new Date(bMs);
  return a.getFullYear() === b.getFullYear() &&
    a.getMonth() === b.getMonth() &&
    a.getDate() === b.getDate();
}

function isLiveAnchorFresh(tsMs, nowMs) {
  if (!tsMs) return false;
  const ageMs = nowMs - tsMs;
  if (ageMs < -5 * 60000) return false;   // reject >5m future clock skew
  if (ageMs > 14 * 3600000) return false; // hard 14h cap
  return isSameLocalDate(tsMs, nowMs) || ageMs <= 4 * 3600000; // handles late-night overrun past midnight, expires by morning
}

function msToDayRelativeMins(tsMs, refNowMs) {
  const d = new Date(refNowMs);
  const midnightMs = new Date(d.getFullYear(), d.getMonth(), d.getDate(), 0, 0, 0, 0).getTime();
  return Math.round((tsMs - midnightMs) / 60000);
}

function formatEtaWindow(arrivalMins, nowMins = null) {
  const safe = nowMins !== null ? Math.max(arrivalMins, nowMins + 2) : arrivalMins;
  let low = Math.floor(safe / 5) * 5;
  if (nowMins !== null && low < nowMins) {
    low = Math.ceil(nowMins / 5) * 5; // NEVER produce a past window start
  }
  const high = low + 10;
  const lowStr = minutesToTimeStr(low);
  const highStr = minutesToTimeStr(high);
  return lowStr.slice(-2) === highStr.slice(-2)
    ? `${lowStr.slice(0, -3)}–${highStr}`
    : `${lowStr}–${highStr}`;
}

function calculateSchedule(dayObj, houses, options = {}) {
  const opt = options || {};
  const liveEnabled = opt.live !== false;
  const nowMs = opt.nowMs !== undefined && opt.nowMs !== null ? opt.nowMs : getAdjustedNowMs();
  const defaultVisit = (dayObj && dayObj.avg_visit_mins) || 20;
  const bufferMins = getDayBufferMins(dayObj);
  const effectiveCapMult =
    opt.capMult !== null && opt.capMult !== undefined
      ? opt.capMult
      : liveEnabled
      ? Math.max(1.08, window.CarolOptimizer.getTrafficProfile("now", new Date(nowMs)).mult)
      : 1.08;

  // Live-anchoring activation gate
  let isLiveAnchored = false;
  let currentIdx = -1;
  let liveStatus = "moving";
  let anchorMs = 0;

  if (liveEnabled && dayObj && houses.length) {
    const liveState = resolveDayLiveState(dayObj, houses, wardPayload && wardPayload.ward_settings);
    const stopIdx = liveState.stopId ? houses.findIndex((h) => h.id === liveState.stopId && !h.visited) : -1;
    currentIdx = stopIdx !== -1 ? stopIdx : houses.findIndex((h) => !h.visited);
    if (currentIdx !== -1) {
      if (liveState.status === "at_home") {
        if (isLiveAnchorFresh(liveState.arrivedAtMs, nowMs)) {
          isLiveAnchored = true;
          liveStatus = "at_home";
          anchorMs = liveState.arrivedAtMs;
        }
      } else if (currentIdx > 0) {
        const prevH = houses[currentIdx - 1];
        let departAnchorMs = prevH && prevH.visited ? parseIsoMs(prevH.checked_in_at) : 0;
        if (!departAnchorMs) {
          for (let i = 0; i < currentIdx; i++) {
            if (houses[i].visited) {
              departAnchorMs = Math.max(departAnchorMs, parseIsoMs(houses[i].checked_in_at));
            }
          }
        }
        if (isLiveAnchorFresh(departAnchorMs, nowMs)) {
          isLiveAnchored = true;
          liveStatus = "moving";
          anchorMs = departAnchorMs;
        }
      }
    }
  }

  let staticCursor = timeStrToMinutes(dayObj ? dayObj.start_time : "14:00");
  let staticCurrentArrivalMins = staticCursor;
  let staticCurrentDepartureMins = staticCursor;
  let cursor = staticCursor;
  const nowMins = msToDayRelativeMins(nowMs, nowMs);
  let totalTravelMins = 0;
  let totalBufferMins = 0;
  let totalCarolMins = 0;
  let totalMiles = 0;

  const computed = houses.map((h, index) => {
    const isWalk = window.CarolOptimizer.isWalkLeg(h);
    const driveFromPrev =
      index === 0 ? 0 : window.CarolOptimizer.calibrateStoredLegMins(h, houses[index - 1], effectiveCapMult);
    const bufferFromPrev = index === 0 || isWalk ? 0 : bufferMins;
    const duration = Number(h.visit_mins) || defaultVisit;

    if (index > 0) {
      staticCursor += driveFromPrev + bufferFromPrev;
      totalTravelMins += driveFromPrev;
      totalBufferMins += bufferFromPrev;
      const miMatch = String(h.distance_label || "").match(/(\d+(?:\.\d+)?)\s*mi\b/i);
      if (miMatch) {
        totalMiles += parseFloat(miMatch[1]);
      } else {
        const prev = houses[index - 1];
        if (prev && typeof prev.lat === "number" && typeof h.lat === "number") {
          totalMiles += window.CarolOptimizer.haversineMiles(prev.lat, prev.lng, h.lat, h.lng) * window.CarolOptimizer.ROAD_CIRCUITY_FACTOR;
        }
      }
    }

    const staticArrivalMins = staticCursor;
    const staticDepartureMins = staticArrivalMins + duration;
    staticCursor = staticDepartureMins;
    if (index === currentIdx) {
      staticCurrentArrivalMins = staticArrivalMins;
      staticCurrentDepartureMins = staticDepartureMins;
    }

    let arrivalMins = staticArrivalMins;
    let departureMins = staticDepartureMins;

    if (isLiveAnchored) {
      if (index < currentIdx) {
        const doneMs = h.visited ? parseIsoMs(h.checked_in_at) : 0;
        if (doneMs && isLiveAnchorFresh(doneMs, nowMs)) {
          departureMins = msToDayRelativeMins(doneMs, nowMs);
          arrivalMins = departureMins - duration;
        } else {
          arrivalMins = staticArrivalMins;
          departureMins = staticDepartureMins;
        }
      } else if (index === currentIdx) {
        if (liveStatus === "at_home") {
          arrivalMins = msToDayRelativeMins(anchorMs, nowMs);
          departureMins = Math.max(arrivalMins + duration, nowMins + 2);
        } else {
          const departedMins = msToDayRelativeMins(anchorMs, nowMs);
          arrivalMins = Math.max(departedMins + driveFromPrev + bufferFromPrev, nowMins + 1);
          departureMins = arrivalMins + duration;
        }
        cursor = departureMins;
      } else {
        // Out-of-order pre-visited stop guard: contributes 0 visit duration and 0 buffer
        if (h.visited === true) {
          arrivalMins = cursor;
          departureMins = cursor;
        } else {
          arrivalMins = cursor + driveFromPrev + bufferFromPrev;
          departureMins = arrivalMins + duration;
          cursor = departureMins;
        }
      }
    }

    totalCarolMins += duration;

    let distFromUser = null;
    if (userCoords && typeof h.lat === "number" && typeof h.lng === "number") {
      distFromUser = window.CarolOptimizer.haversineMiles(userCoords.lat, userCoords.lng, h.lat, h.lng);
    }

    return {
      ...h,
      index,
      isLast: index === houses.length - 1,
      isWalk,
      driveFromPrev,
      bufferFromPrev,
      arrivalMins,
      departureMins,
      arrivalFormatted: minutesToTimeStr(arrivalMins),
      departureFormatted: minutesToTimeStr(departureMins),
      duration,
      distFromUser
    };
  });

  // Measure behind/ahead strictly against scheduled start time at the active stop (immune to skipped stops!)
  const scheduleDeltaMins =
    isLiveAnchored && currentIdx >= 0 && computed[currentIdx]
      ? liveStatus === "at_home"
        ? computed[currentIdx].departureMins - staticCurrentDepartureMins
        : computed[currentIdx].arrivalMins - staticCurrentArrivalMins
      : 0;

  return {
    computed,
    totalTravelMins,
    totalBufferMins,
    bufferMins,
    totalCarolMins,
    totalMiles,
    isLiveAnchored,
    scheduleDeltaMins
  };
}

function getNavUrl(address, lat, lng) {
  const encoded = encodeURIComponent(address);
  if (prefs.primaryNavApp === "apple") {
    return `https://maps.apple.com/?daddr=${encoded}&dirflg=d`;
  }
  if (prefs.primaryNavApp === "waze") {
    return typeof lat === "number" && typeof lng === "number"
      ? `https://waze.com/ul?ll=${lat},${lng}&navigate=yes`
      : `https://waze.com/ul?q=${encoded}&navigate=yes`;
  }
  return `https://www.google.com/maps/dir/?api=1&destination=${encoded}&travelmode=driving`;
}

// ---------- Offline Multi-Day SVG Route Map (Zoom + Pan + Other Days Dimmed + Active Day Bright) ----------

let mapZoom = 1;
let mapPanX = 0;
let mapPanY = 0;
let mapDrag = null;
let mapFullscreen = false;
let pendingFullscreenMapOnLoad =
  (new URLSearchParams(window.location.search).get("view") || "").trim().toLowerCase() === "map";
let mapShowLabels = false;
let mapShowMiles = true;
let lastMapRenderArgs = null;

function openRouteMapFullscreen(showNames = false) {
  if (showNames) {
    mapShowLabels = true;
    const lblBtn = document.getElementById("btn-map-labels");
    if (lblBtn) lblBtn.classList.add("active");
  }
  if (!snapshotOpen) {
    snapshotOpen = true;
    const bar = document.getElementById("snapshot-bar");
    const chev = document.getElementById("snapshot-chevron");
    if (bar) bar.classList.add("expanded");
    if (chev) chev.textContent = "Hide Map ▴";
  }
  if (!mapFullscreen) {
    toggleMapFullscreen();
  } else if (showNames) {
    rerenderRouteMapOnly();
  }
}

function toggleMapFullscreen() {
  mapFullscreen = !mapFullscreen;
  const wrap = document.getElementById("route-svg-wrap");
  const btn = document.getElementById("btn-map-fullscreen");
  if (wrap) wrap.classList.toggle("fullscreen", mapFullscreen);
  if (btn) {
    btn.textContent = mapFullscreen ? "✕" : "⛶";
    btn.title = mapFullscreen ? "Restore Map" : "Full Screen Map";
    btn.classList.toggle("active", mapFullscreen);
  }
  // Wait 1 frame so flexbox lays out the full-screen viewport before measuring W x H
  requestAnimationFrame(() => rerenderRouteMapOnly());
}

window.addEventListener("resize", () => {
  if (snapshotOpen || mapFullscreen) rerenderRouteMapOnly();
});

function toggleMapLabels() {
  mapShowLabels = !mapShowLabels;
  const btn = document.getElementById("btn-map-labels");
  if (btn) btn.classList.toggle("active", mapShowLabels);
  rerenderRouteMapOnly();
}

function toggleMapMiles() {
  mapShowMiles = !mapShowMiles;
  const btn = document.getElementById("btn-map-miles");
  if (btn) btn.classList.toggle("active", mapShowMiles);
  rerenderRouteMapOnly();
}

function selectMapPin(stopId) {
  if (!lastMapRenderArgs) return;
  const stop = (lastMapRenderArgs.computed || []).find((s) => s.id === stopId);
  const bar = document.getElementById("map-pin-bar");
  if (!stop || !bar) return;
  const navUrl = getNavUrl(stop.address, stop.lat, stop.lng);
  const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
  const days = getDays();
  const moveHtml = isAdmin
    ? days.length > 1
      ? `
        <div class="map-pin-move">
          <label for="map-pin-day-select">📅 Day:</label>
          <select id="map-pin-day-select" aria-label="Reassign house to another Carol Day">
            ${days
              .map(
                (d) =>
                  `<option value="${d.id}" ${d.id === stop.carol_day_id ? "selected" : ""}>${escapeHtml(d.label)}</option>`
              )
              .join("")}
          </select>
          <button id="btn-map-pin-move" class="mini-btn gold" onclick="moveMapPinHouseToDay('${stop.id}')">💾 Save</button>
          <span class="map-pin-vdiv" aria-hidden="true"></span>
          <button id="btn-map-pin-delete" class="mini-btn danger" onclick="deleteMapPinHouse('${stop.id}')" title="Delete House from Schedule" aria-label="Delete House">🗑️</button>
        </div>
      `
      : `
        <div class="map-pin-move" style="justify-content: space-between;">
          <span style="font-size:0.75rem;font-weight:800;color:var(--text-muted);">🔐 Admin Action</span>
          <button id="btn-map-pin-delete" class="mini-btn danger" onclick="deleteMapPinHouse('${stop.id}')">🗑️ Delete House</button>
        </div>
      `
    : "";

  bar.innerHTML = `
    <div class="map-pin-top">
      <div style="min-width:0;flex:1;">
        <div style="font-weight:900;color:var(--text-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">#${stop.index + 1} ${escapeHtml(stop.family_name)}</div>
        <div style="font-size:0.74rem;color:var(--text-muted);">${isEndStop(stop) ? `Arrive ${stop.arrivalFormatted}` : `${stop.arrivalFormatted} – ${stop.departureFormatted}`} • ${escapeHtml(stop.distance_label || "Start")}</div>
      </div>
      <div style="display:flex;gap:5px;flex-shrink:0;">
        <a class="mini-btn mint" href="${navUrl}" target="_blank" rel="noopener" style="text-decoration:none;">🧭 Go</a>
        ${!mapFullscreen ? `<button class="mini-btn" onclick="jumpToStop('${stop.id}')">View</button>` : ""}
        <button class="mini-btn" onclick="document.getElementById('map-pin-bar').classList.remove('visible')">✕</button>
      </div>
    </div>
    ${moveHtml}
  `;
  bar.classList.add("visible");
}

async function moveMapPinHouseToDay(houseId) {
  if (!adminSession.unlocked || adminSession.wardId !== activeWardId || !sbClient || !wardPayload?.active_season) {
    return showToast("Unlock 🔐 Admin first to reassign days");
  }
  const newDayId = document.getElementById("map-pin-day-select")?.value || "";
  const existing = (wardPayload.ward_houses || []).find((x) => x.id === houseId);
  if (!existing || !newDayId) return;
  if (newDayId === existing.carol_day_id) {
    return showToast("Already assigned to this day");
  }

  const btn = document.getElementById("btn-map-pin-move");
  if (btn) {
    btn.disabled = true;
    btn.textContent = "Saving...";
  }

  try {
    const oldDayId = existing.carol_day_id;
    const oldDayHouses = window.CarolOptimizer.recomputeLegEstimates(
      getDayHouses(oldDayId).filter((h) => h.id !== houseId),
      "afternoon"
    );
    if (oldDayHouses.length >= 2) {
      await window.CarolOptimizer.refreshRouteLegsWithTraffic(oldDayHouses, "afternoon");
    }

    const targetDayHouses = getDayHouses(newDayId).map((h) => ({ ...h }));
    const movedHouse = {
      ...existing,
      carol_day_id: newDayId,
      stop_role: null,
      visited: false,
      checked_in_at: null
    };
    const coords =
      typeof existing.lat === "number" && typeof existing.lng === "number"
        ? { lat: existing.lat, lng: existing.lng }
        : null;
    const { insertIdx } = window.CarolOptimizer.findBestInsertionSlot(targetDayHouses, coords);
    targetDayHouses.splice(insertIdx, 0, movedHouse);
    const updatedTarget = window.CarolOptimizer.recomputeLegEstimates(targetDayHouses, "afternoon");
    if (updatedTarget.length >= 2) {
      await window.CarolOptimizer.refreshRouteLegsWithTraffic(updatedTarget, "afternoon");
    }

    const { data: d1 } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: oldDayId,
      p_houses: oldDayHouses,
      p_replace_day: true
    });
    const { data: d2 } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: newDayId,
      p_houses: updatedTarget,
      p_replace_day: true
    });

    if (d1 && d1.ok && d2 && d2.ok) {
      const pinBar = document.getElementById("map-pin-bar");
      if (pinBar) pinBar.classList.remove("visible");
      await syncActiveWardOnline(true);
      broadcastPiiFreeEtaShift(oldDayId, 0, new Date().toISOString(), { structure_changed: true });
      broadcastPiiFreeEtaShift(newDayId, 0, new Date().toISOString(), { structure_changed: true });
      populateAdminControls();
      const targetLabel = (getDays().find((d) => d.id === newDayId) || {}).label || "selected day";
      showToast(`✅ Moved ${existing.family_name} to ${targetLabel} (Stop #${insertIdx + 1}) & synced for all!`);
    } else {
      showToast("Could not move house to the selected day.");
    }
  } catch (e) {
    showToast("Save failed — check internet connection.");
  } finally {
    if (btn) {
      btn.disabled = false;
      btn.textContent = "💾 Save";
    }
  }
}

async function deleteMapPinHouse(houseId) {
  if (!adminSession.unlocked || adminSession.wardId !== activeWardId || !sbClient || !wardPayload?.active_season) {
    return showToast("Unlock 🔐 Admin first to delete houses");
  }
  const existing = (wardPayload.ward_houses || []).find((x) => x.id === houseId);
  if (!existing) return;
  const dayObj = getDays().find((d) => d.id === existing.carol_day_id);
  const dayLabel = dayObj ? dayObj.label : "this day";

  if (!window.confirm(`Delete "${existing.family_name}" (${existing.address}) from ${dayLabel}?\n\nThis updates all phones and cannot be undone.`)) {
    return;
  }

  const btn = document.getElementById("btn-map-pin-delete");
  if (btn) btn.disabled = true;

  try {
    const remaining = window.CarolOptimizer.recomputeLegEstimates(
      getDayHouses(existing.carol_day_id).filter((h) => h.id !== houseId),
      "afternoon"
    );
    if (remaining.length >= 2) {
      await window.CarolOptimizer.refreshRouteLegsWithTraffic(remaining, "afternoon");
    }

    const { data, error } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: existing.carol_day_id,
      p_houses: remaining,
      p_replace_day: true
    });

    if (!error && data && data.ok) {
      const pinBar = document.getElementById("map-pin-bar");
      if (pinBar) pinBar.classList.remove("visible");
      await syncActiveWardOnline(true);
      broadcastPiiFreeEtaShift(existing.carol_day_id, 0, new Date().toISOString(), { structure_changed: true });
      populateAdminControls();
      showToast(`🗑️ Deleted ${existing.family_name} from ${dayLabel} & synced for all`);
    } else {
      showToast(`Delete failed: ${(data && data.error) || (error && error.message) || "Error"}`);
    }
  } catch (e) {
    showToast("Delete failed — check internet connection.");
  } finally {
    if (btn) btn.disabled = false;
  }
}

function rerenderRouteMapOnly() {
  if (!lastMapRenderArgs) return;
  const el = document.getElementById("route-svg-container");
  if (!el) return;
  if (mapZoom <= 1) {
    mapZoom = 1;
    mapPanX = 0;
    mapPanY = 0;
  }
  const vp = document.getElementById("route-svg-viewport");
  const maxPanX = (mapZoom - 1) * ((vp && vp.clientWidth) || 380) * 0.55;
  const maxPanY = (mapZoom - 1) * ((vp && vp.clientHeight) || 320) * 0.55;
  mapPanX = Math.max(-maxPanX, Math.min(maxPanX, mapPanX));
  mapPanY = Math.max(-maxPanY, Math.min(maxPanY, mapPanY));
  el.style.transform = "";
  const resetBtn = document.getElementById("btn-map-reset");
  if (resetBtn) resetBtn.style.display = mapZoom > 1 ? "grid" : "none";
  el.innerHTML = renderOfflineRouteSvg(lastMapRenderArgs.computed, lastMapRenderArgs.nextIndex, null, lastMapRenderArgs.liveStatus || "moving");
}

function zoomRouteMap(delta) {
  mapZoom = Math.max(1, Math.min(6.5, Number((mapZoom + delta).toFixed(2))));
  rerenderRouteMapOnly();
}

function resetRouteMapZoom() {
  mapZoom = 1;
  mapPanX = 0;
  mapPanY = 0;
  rerenderRouteMapOnly();
}

let mapPinch = null;
let mapRafPending = false;

function scheduleMapRerender() {
  if (mapRafPending) return;
  mapRafPending = true;
  requestAnimationFrame(() => {
    mapRafPending = false;
    rerenderRouteMapOnly();
  });
}

function initRouteMapPanHandlers() {
  const vp = document.getElementById("route-svg-viewport");
  if (!vp || vp.dataset.panBound) return;
  vp.dataset.panBound = "1";

  const getContainer = () => document.getElementById("route-svg-container");

  // Mouse / single-pointer pan (non-touch)
  vp.addEventListener("pointerdown", (e) => {
    if (e.pointerType === "touch") return;
    if (mapZoom <= 1) return;
    mapDrag = { startX: e.clientX, startY: e.clientY, origX: mapPanX, origY: mapPanY };
  });

  window.addEventListener("pointermove", (e) => {
    if (e.pointerType === "touch" || !mapDrag) return;
    mapPanX = mapDrag.origX + (e.clientX - mapDrag.startX);
    mapPanY = mapDrag.origY + (e.clientY - mapDrag.startY);
    scheduleMapRerender();
  });

  window.addEventListener("pointerup", (e) => {
    if (e.pointerType === "touch") return;
    mapDrag = null;
  });

  // Block iOS Safari native page pinch-zoom inside the map viewport
  ["gesturestart", "gesturechange", "gestureend"].forEach((evt) => {
    vp.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
  });

  // Native Mobile Touch: 60fps GPU-transformed 2-finger Pinch-to-Zoom + 1-finger Pan
  // (Never replaces innerHTML mid-gesture so iOS/Android touchmove targets never detach!)
  let touchPan = null;

  function commitPinchOrPan() {
    const el = getContainer();
    if (mapPinch && mapPinch.moved) {
      mapZoom = mapPinch.pendingZoom;
      mapPanX = mapPinch.pendingPanX;
      mapPanY = mapPinch.pendingPanY;
      if (el) el.style.transform = "";
      mapPinch = null;
      rerenderRouteMapOnly();
      return;
    }
    if (touchPan && touchPan.moved) {
      mapPanX = touchPan.pendingPanX;
      mapPanY = touchPan.pendingPanY;
      if (el) el.style.transform = "";
      touchPan = null;
      rerenderRouteMapOnly();
      return;
    }
    if (el) el.style.transform = "";
    mapPinch = null;
    touchPan = null;
  }

  vp.addEventListener(
    "touchstart",
    (e) => {
      if (e.touches.length === 2) {
        e.preventDefault();
        // If user was mid-pan before putting 2nd finger down, commit pan first
        if (touchPan && touchPan.moved) {
          mapPanX = touchPan.pendingPanX;
          mapPanY = touchPan.pendingPanY;
          const el = getContainer();
          if (el) el.style.transform = "";
          rerenderRouteMapOnly();
        }
        touchPan = null;
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const rect = vp.getBoundingClientRect();
        mapPinch = {
          startDist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1,
          startZoom: mapZoom,
          startMidX: (t1.clientX + t2.clientX) / 2,
          startMidY: (t1.clientY + t2.clientY) / 2,
          cx: rect.left + rect.width / 2,
          cy: rect.top + rect.height / 2,
          origPanX: mapPanX,
          origPanY: mapPanY,
          pendingZoom: mapZoom,
          pendingPanX: mapPanX,
          pendingPanY: mapPanY,
          moved: false
        };
      } else if (e.touches.length === 1 && mapZoom > 1) {
        mapPinch = null;
        const t = e.touches[0];
        touchPan = {
          startX: t.clientX,
          startY: t.clientY,
          origX: mapPanX,
          origY: mapPanY,
          pendingPanX: mapPanX,
          pendingPanY: mapPanY,
          moved: false
        };
      }
    },
    { passive: false }
  );

  vp.addEventListener(
    "touchmove",
    (e) => {
      const el = getContainer();
      if (e.touches.length === 2) {
        e.preventDefault();
        if (!mapPinch) {
          const t1 = e.touches[0];
          const t2 = e.touches[1];
          const rect = vp.getBoundingClientRect();
          mapPinch = {
            startDist: Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1,
            startZoom: mapZoom,
            startMidX: (t1.clientX + t2.clientX) / 2,
            startMidY: (t1.clientY + t2.clientY) / 2,
            cx: rect.left + rect.width / 2,
            cy: rect.top + rect.height / 2,
            origPanX: mapPanX,
            origPanY: mapPanY,
            pendingZoom: mapZoom,
            pendingPanX: mapPanX,
            pendingPanY: mapPanY,
            moved: false
          };
          return;
        }
        const t1 = e.touches[0];
        const t2 = e.touches[1];
        const dist = Math.hypot(t2.clientX - t1.clientX, t2.clientY - t1.clientY) || 1;
        const midX = (t1.clientX + t2.clientX) / 2;
        const midY = (t1.clientY + t2.clientY) / 2;
        const nextZoom = Math.max(1, Math.min(5, Number((mapPinch.startZoom * (dist / mapPinch.startDist)).toFixed(3))));
        const s = nextZoom / mapPinch.startZoom;
        const dx = midX - mapPinch.startMidX;
        const dy = midY - mapPinch.startMidY;
        const ox = mapPinch.startMidX - mapPinch.cx;
        const oy = mapPinch.startMidY - mapPinch.cy;
        const tx = dx + ox * (1 - s);
        const ty = dy + oy * (1 - s);

        mapPinch.pendingZoom = nextZoom;
        mapPinch.pendingPanX = mapPinch.origPanX * s + tx;
        mapPinch.pendingPanY = mapPinch.origPanY * s + ty;
        mapPinch.moved = true;

        if (el) {
          el.style.transformOrigin = "center center";
          el.style.transform = `translate3d(${tx.toFixed(1)}px, ${ty.toFixed(1)}px, 0) scale(${s.toFixed(3)})`;
        }
      } else if (e.touches.length === 1 && touchPan && mapZoom > 1) {
        const t = e.touches[0];
        const dx = t.clientX - touchPan.startX;
        const dy = t.clientY - touchPan.startY;
        if (Math.hypot(dx, dy) > 4) {
          e.preventDefault();
          touchPan.pendingPanX = touchPan.origX + dx;
          touchPan.pendingPanY = touchPan.origY + dy;
          touchPan.moved = true;
          if (el) {
            el.style.transformOrigin = "center center";
            el.style.transform = `translate3d(${dx.toFixed(1)}px, ${dy.toFixed(1)}px, 0)`;
          }
        }
      }
    },
    { passive: false }
  );

  vp.addEventListener("touchend", (e) => {
    if (e.touches.length < 2 && mapPinch) {
      commitPinchOrPan();
    } else if (e.touches.length === 0 && touchPan) {
      commitPinchOrPan();
    }
  });

  vp.addEventListener("touchcancel", () => {
    commitPinchOrPan();
  });

  vp.addEventListener(
    "wheel",
    (e) => {
      e.preventDefault();
      zoomRouteMap(e.deltaY < 0 ? 0.35 : -0.35);
    },
    { passive: false }
  );
}

const SANTA_FACE_SVG_INNER = `
  <path d="M5.5 11.2 C6.2 5.2, 12.2 3.2, 17.6 6.8 L19.4 9.2 L17.4 10.6 C15.2 9.2, 9.2 9.2, 5.5 11.2 Z" fill="#DC2626" stroke="#991B1B" stroke-width="0.7" />
  <circle cx="19.6" cy="9.4" r="2.2" fill="#FEFBF3" />
  <rect x="4.5" y="9.8" width="13.8" height="2.9" rx="1.4" fill="#FEFBF3" />
  <circle cx="11.4" cy="14.2" r="4.6" fill="#FCD5B5" />
  <circle cx="9.8" cy="13.5" r="0.7" fill="#1E293B" />
  <circle cx="13.0" cy="13.5" r="0.7" fill="#1E293B" />
  <circle cx="8.7" cy="14.7" r="0.85" fill="#FCA5A5" opacity="0.7" />
  <circle cx="14.1" cy="14.7" r="0.85" fill="#FCA5A5" opacity="0.7" />
  <path d="M6.8 14.8 C6.8 19.6, 9.2 21.8, 11.4 21.8 C13.6 21.8, 16.0 19.6, 16.0 14.8 C14.6 15.8, 13.0 16.0, 11.4 15.5 C9.8 16.0, 8.2 15.8, 6.8 14.8 Z" fill="#FEFBF3" />
  <circle cx="11.4" cy="14.7" r="0.9" fill="#EF4444" />
`;

function renderMiniSantaSvg(size = 18) {
  return `<svg class="mini-santa-icon" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" aria-hidden="true">${SANTA_FACE_SVG_INNER}</svg>`;
}

function renderDancingSantaSceneSvg() {
  return `
    <div class="hero-santa-dance-art" aria-hidden="true">
      <svg class="dancing-santa-svg" viewBox="0 0 96 72" width="82" height="62" fill="none">
        <defs>
          <radialGradient id="santaDanceHalo" cx="58%" cy="54%" r="48%">
            <stop offset="0%" stop-color="#FDE68A" stop-opacity="0.48" />
            <stop offset="58%" stop-color="#34D399" stop-opacity="0.18" />
            <stop offset="100%" stop-color="#34D399" stop-opacity="0" />
          </radialGradient>
        </defs>
        <ellipse cx="56" cy="40" rx="34" ry="26" fill="url(#santaDanceHalo)" />
        <!-- Cozy Glowing Family Home Silhouette (Left Background) -->
        <g class="santa-scene-home">
          <path d="M5 37 L22 21 L39 37 Z" fill="#B91C1C" stroke="#F5C542" stroke-width="1.2" stroke-linejoin="round" />
          <rect x="9" y="36" width="26" height="24" rx="2" class="santa-home-wall" />
          <rect x="13" y="41" width="7" height="7" rx="1" fill="#FDE68A" />
          <rect x="24" y="41" width="7" height="7" rx="1" fill="#FDE68A" />
          <rect x="19" y="50" width="6" height="10" rx="1" fill="#92400E" />
          <circle cx="22" cy="18" r="2.2" fill="#FDE68A" />
        </g>
        <!-- Floating Musical Notes -->
        <text class="santa-note santa-note-1" x="34" y="21" font-size="11" font-weight="900">♪</text>
        <text class="santa-note santa-note-2" x="77" y="18" font-size="13" font-weight="900">♫</text>
        <text class="santa-note santa-note-3" x="84" y="34" font-size="10" font-weight="900">♪</text>
        <!-- Full-Body Dancing Santa -->
        <g class="santa-dance-body">
          <!-- Shadow -->
          <ellipse cx="58" cy="63.5" rx="12" ry="2.6" fill="rgba(0,0,0,0.28)" />
          <!-- Boots -->
          <ellipse cx="52.5" cy="61.5" rx="4.2" ry="2.6" fill="#0F172A" />
          <ellipse cx="63.5" cy="61.5" rx="4.2" ry="2.6" fill="#0F172A" />
          <!-- Left Waving Arm -->
          <g class="santa-arm-l">
            <path d="M47 41 Q39 36 37 29" stroke="#DC2626" stroke-width="5.2" stroke-linecap="round" />
            <circle cx="37" cy="28" r="2.6" fill="#FEFBF3" />
          </g>
          <!-- Right Waving Arm -->
          <g class="santa-arm-r">
            <path d="M69 41 Q77 35 79 28" stroke="#DC2626" stroke-width="5.2" stroke-linecap="round" />
            <circle cx="79" cy="27" r="2.6" fill="#FEFBF3" />
          </g>
          <!-- Crimson Coat Body -->
          <path d="M47 36 C44 45, 44 55, 47 59 L69 59 C72 55, 72 45, 69 36 Z" fill="#DC2626" />
          <!-- White Fur Hem & Center Trim -->
          <rect x="46" y="56.2" width="24" height="3.6" rx="1.8" fill="#FEFBF3" />
          <rect x="56.3" y="37" width="3.4" height="20" rx="1.5" fill="#FEFBF3" />
          <!-- Belt & Gold Buckle -->
          <rect x="45.6" y="47.2" width="24.8" height="3.8" rx="1.4" fill="#0F172A" />
          <rect x="54.8" y="46.4" width="6.4" height="5.4" rx="1.2" fill="none" stroke="#F5C542" stroke-width="1.6" />
          <!-- Santa Head (Matches SANTA_FACE_SVG_INNER DNA) -->
          <g transform="translate(46.5, 13.5) scale(1.0)">
            ${SANTA_FACE_SVG_INNER}
          </g>
        </g>
      </svg>
    </div>
  `;
}

// ---------- Lightweight Live Weather for "Santa is Moving" Scene (30m cache, zero polling) ----------

const WEATHER_CACHE_KEY = "carol_wx_v1";
const WEATHER_TTL_MS = 30 * 60 * 1000;
const WEATHER_FAIL_BACKOFF_MS = 5 * 60 * 1000;
let currentWeatherState = null;
let currentWeatherCoordKey = "";
let weatherFetchInFlight = false;
let weatherNextAttemptMs = 0;

function mapWmoToWeather(code, isDay) {
  const c = Number(code);
  const day = Number(isDay) === 1;
  if ([71, 73, 75, 77, 85, 86].includes(c)) {
    return { kind: "snow", label: "Snow", icon: "❄️" };
  }
  if ((c >= 51 && c <= 67) || (c >= 80 && c <= 82) || c >= 95) {
    return { kind: "rain", label: c >= 95 ? "Storm" : "Rain", icon: c >= 95 ? "⛈️" : "🌧️" };
  }
  if ([2, 3, 45, 48].includes(c)) {
    return { kind: "cloudy", label: c >= 45 ? "Foggy" : "Cloudy", icon: "☁️" };
  }
  if (day) {
    return { kind: "sunny", label: "Clear", icon: "☀️" };
  }
  return { kind: "clear", label: "Clear", icon: "🌙" };
}

function maybeLoadWardWeather(computed) {
  if (typeof fetch !== "function") return;
  const validPt = (computed || []).find((s) => typeof s.lat === "number" && typeof s.lng === "number" && !Number.isNaN(s.lat) && !Number.isNaN(s.lng));
  const lat = validPt ? Number(validPt.lat.toFixed(2)) : 35.06;
  const lng = validPt ? Number(validPt.lng.toFixed(2)) : -80.78;
  const coordKey = `${lat},${lng}`;

  if (currentWeatherCoordKey && currentWeatherCoordKey !== coordKey) {
    currentWeatherState = null;
    currentWeatherCoordKey = coordKey;
  }

  try {
    const raw = localStorage.getItem(WEATHER_CACHE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (parsed && parsed.key === coordKey && parsed.ts && Date.now() - parsed.ts < WEATHER_TTL_MS && parsed.weather) {
        currentWeatherState = parsed.weather;
        currentWeatherCoordKey = coordKey;
        return;
      }
    }
  } catch (e) {}

  if (
    weatherFetchInFlight ||
    Date.now() < weatherNextAttemptMs ||
    (typeof navigator !== "undefined" && navigator.onLine === false)
  ) {
    return;
  }
  weatherFetchInFlight = true;
  currentWeatherCoordKey = coordKey;
  setTimeout(async () => {
    const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
    const tid = ctrl ? setTimeout(() => ctrl.abort(), 3500) : null;
    try {
      const url = `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=weather_code,is_day&timezone=auto`;
      const resp = await fetch(url, { signal: ctrl ? ctrl.signal : undefined });
      if (!resp.ok) {
        weatherNextAttemptMs = Date.now() + WEATHER_FAIL_BACKOFF_MS;
        return;
      }
      const data = await resp.json();
      if (data && data.current && typeof data.current.weather_code === "number") {
        const wx = mapWmoToWeather(data.current.weather_code, data.current.is_day);
        currentWeatherState = wx;
        try {
          localStorage.setItem(WEATHER_CACHE_KEY, JSON.stringify({ key: coordKey, ts: Date.now(), weather: wx }));
        } catch (e) {}
        const trackHost = document.getElementById("hero-moving-track-host");
        if (trackHost) {
          trackHost.innerHTML = renderMovingSleighSceneSvg(currentWeatherState);
        }
      }
    } catch (e) {
      // Silent fallback to default starlight sky + 5m retry backoff so poor signal never spams requests
      weatherNextAttemptMs = Date.now() + WEATHER_FAIL_BACKOFF_MS;
    } finally {
      if (tid) clearTimeout(tid);
      weatherFetchInFlight = false;
    }
  }, 900);
}

function renderMovingWeatherOverlaySvg(weather) {
  const kind = weather && weather.kind ? weather.kind : "clear";
  if (kind === "snow") {
    return `
      <g class="wx-snow-layer" fill="#F8FAFC">
        <circle class="wx-snow-flake" cx="24" cy="4" r="1.5" />
        <circle class="wx-snow-flake d2" cx="56" cy="2" r="1.8" />
        <circle class="wx-snow-flake d3" cx="88" cy="6" r="1.4" />
        <circle class="wx-snow-flake" cx="120" cy="3" r="1.7" />
        <circle class="wx-snow-flake d2" cx="152" cy="5" r="1.5" />
        <circle class="wx-snow-flake d3" cx="182" cy="2" r="1.8" />
        <circle class="wx-snow-flake" cx="204" cy="6" r="1.3" />
      </g>
    `;
  }
  if (kind === "rain") {
    return `
      <g class="wx-rain-layer" stroke="#7DD3FC" stroke-width="1.2" stroke-linecap="round">
        <line class="wx-rain-drop" x1="28" y1="2" x2="24" y2="10" />
        <line class="wx-rain-drop d2" x1="58" y1="0" x2="54" y2="8" />
        <line class="wx-rain-drop d3" x1="88" y1="4" x2="84" y2="12" />
        <line class="wx-rain-drop" x1="118" y1="1" x2="114" y2="9" />
        <line class="wx-rain-drop d2" x1="148" y1="3" x2="144" y2="11" />
        <line class="wx-rain-drop d3" x1="178" y1="0" x2="174" y2="8" />
        <line class="wx-rain-drop" x1="202" y1="4" x2="198" y2="12" />
      </g>
    `;
  }
  if (kind === "cloudy") {
    return `
      <g class="wx-cloud-layer" fill="#CBD5E1" opacity="0.34">
        <g class="wx-cloud">
          <ellipse cx="64" cy="12" rx="16" ry="5.5" />
          <ellipse cx="74" cy="10" rx="11" ry="4.5" />
        </g>
        <g class="wx-cloud d2">
          <ellipse cx="154" cy="11" rx="18" ry="5.5" />
          <ellipse cx="165" cy="9" rx="12" ry="4.5" />
        </g>
      </g>
    `;
  }
  if (kind === "sunny") {
    return `
      <g class="wx-sun-rays">
        <circle cx="48" cy="13" r="6" fill="#FBBF24" opacity="0.88" />
        <circle cx="48" cy="13" r="10" fill="#FDE68A" opacity="0.22" />
      </g>
    `;
  }
  return `
    <circle cx="34" cy="11" r="1.2" fill="#FDE68A" opacity="0.65" />
    <circle cx="98" cy="8" r="1.4" fill="#FDE68A" opacity="0.7" />
    <circle cx="158" cy="12" r="1.1" fill="#FDE68A" opacity="0.55" />
  `;
}

function renderMovingSleighSceneSvg(weather = currentWeatherState) {
  const wxBadge = weather && weather.label
    ? `<span class="wx-badge">${escapeHtml(weather.icon || "")} ${escapeHtml(weather.label)}</span>`
    : "";
  return `
    <div class="hero-santa-moving-track" aria-hidden="true">
      ${wxBadge}
      <svg class="moving-scene-backdrop" viewBox="0 0 260 48" preserveAspectRatio="none" width="100%" height="46" fill="none">
        <!-- Starlight Path -->
        <line x1="10" y1="34" x2="212" y2="34" stroke="#F5C542" stroke-width="1.5" stroke-dasharray="4 5" opacity="0.55" />
        ${renderMovingWeatherOverlaySvg(weather)}
        <!-- Cozy Destination Home Anchored on Right -->
        <g transform="translate(212, 8)">
          <path d="M2 16 L20 2 L38 16 Z" fill="#DC2626" stroke="#F5C542" stroke-width="1.3" stroke-linejoin="round" />
          <rect x="6" y="15" width="28" height="21" rx="2" class="santa-home-wall" />
          <rect x="10" y="20" width="7" height="7" rx="1" fill="#FDE68A" />
          <rect x="23" y="20" width="7" height="7" rx="1" fill="#FDE68A" />
          <rect x="17" y="26" width="6" height="10" rx="1" fill="#92400E" />
          <circle cx="20" cy="0" r="2" fill="#FDE68A" />
        </g>
      </svg>
      <span class="santa-moving-runner">
        <svg width="96" height="34" viewBox="0 0 84 26" fill="none">
          <circle cx="4" cy="17" r="1.1" fill="#FDE68A" opacity="0.45" />
          <circle cx="10" cy="15" r="1.4" fill="#FDE68A" opacity="0.65" />
          <circle cx="16" cy="18" r="1.0" fill="#F5C542" opacity="0.75" />
          <path d="M19 18 C22 18, 24 14, 26 12 L37 12 C38.5 12, 40 15.5, 42 16 L43 18 Z" fill="#DC2626" stroke="#F5C542" stroke-width="0.9" />
          <path d="M18 21 L44 21 C46 21, 47.5 19.2, 47 17.8" stroke="#F5C542" stroke-width="1.3" stroke-linecap="round" />
          <line x1="25" y1="18" x2="25" y2="21" stroke="#F5C542" stroke-width="1.1" />
          <line x1="38" y1="18" x2="38" y2="21" stroke="#F5C542" stroke-width="1.1" />
          <circle cx="24.5" cy="10.5" r="3" fill="#059669" stroke="#F5C542" stroke-width="0.7" />
          <circle cx="32.5" cy="9.2" r="2.6" fill="#FCD5B5" />
          <path d="M30 9.6 C30 12.2, 31.3 13.2, 32.5 13.2 C33.7 13.2, 35 12.2, 35 9.6 Z" fill="#FEFBF3" />
          <path d="M29.6 7.8 C30.5 4.4, 34 4.2, 35.8 7.4 Z" fill="#DC2626" />
          <circle cx="29.4" cy="7.6" r="1.2" fill="#FEFBF3" />
          <path d="M35.5 10.5 Q46 14 57 12" stroke="#FDE68A" stroke-width="0.8" opacity="0.85" />
          <g fill="#D9A441">
            <ellipse cx="63" cy="14.5" rx="6.2" ry="3.1" />
            <path d="M67 12.5 L71 7.8 L74 8.5 L72.5 11.2 L68.5 14.5 Z" />
            <path d="M70.5 7.8 L69.2 4.5 M70.5 7.8 L72.2 4.8 M69.8 6 L68 5.5" stroke="#FDE68A" stroke-width="0.9" stroke-linecap="round" />
            <path d="M59 17 L56.5 21.5 M61.5 17 L61 21.5 M66 16.8 L68.5 21 M67.5 16.2 L71.5 19.2" stroke="#D9A441" stroke-width="1.3" stroke-linecap="round" />
            <circle cx="74.4" cy="9.2" r="1.3" fill="#EF4444" />
          </g>
        </svg>
      </span>
    </div>
  `;
}

function renderMapSantaNodeSvg(px, py, showCircle = true) {
  if (!showCircle) {
    return `
      <g transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
        <g class="map-santa-bob">
          <g transform="translate(-11, -11.6) scale(0.94)">${SANTA_FACE_SVG_INNER}</g>
        </g>
      </g>
    `;
  }
  return `
    <g transform="translate(${px.toFixed(1)}, ${py.toFixed(1)})">
      <circle cx="0" cy="0" r="16.5" fill="rgba(245,158,11,0.3)" />
      <g class="map-santa-bob">
        <circle cx="0" cy="0" r="12.2" fill="#0B251D" stroke="#F5C542" stroke-width="2.2" />
        <g transform="translate(-10.2, -10.8) scale(0.86)">${SANTA_FACE_SVG_INNER}</g>
      </g>
    </g>
  `;
}

function renderOfflineRouteSvg(computed, nextIndex, printOpts = null, liveStatus = "moving") {
  const isPrint = !!printOpts;
  if (!isPrint) lastMapRenderArgs = { computed, nextIndex, liveStatus };
  const zoomVal = isPrint ? 1 : mapZoom;
  // After 4 '+' taps (1.0 + 4*0.45 = 2.80), smoothly scale up stop numbers, pins & family names with zoom
  const uiScale = !isPrint && zoomVal > 2.8 ? Math.min(1.85, 1 + (zoomVal - 2.8) * 0.28) : 1;
  const panXVal = isPrint ? 0 : mapPanX;
  const panYVal = isPrint ? 0 : mapPanY;
  const showLabelsVal = isPrint ? true : mapShowLabels;
  const showMilesVal = isPrint ? true : mapShowMiles;
  const days = getDays();
  const otherDayGroups = days
    .filter((d) => d.id !== activeDayId)
    .map((d) => ({
      day: d,
      houses: getDayHouses(d.id).filter(
        (h) => typeof h.lat === "number" && typeof h.lng === "number" && !Number.isNaN(h.lat) && !Number.isNaN(h.lng)
      )
    }))
    .filter((g) => g.houses.length > 0);

  const activePts = computed.filter(
    (s) => typeof s.lat === "number" && typeof s.lng === "number" && !Number.isNaN(s.lat) && !Number.isNaN(s.lng)
  );
  const allPts = [...activePts, ...otherDayGroups.flatMap((g) => g.houses)];

  if (allPts.length < 2) {
    const isAdminNow = adminSession.unlocked && adminSession.wardId === activeWardId;
    return `<div style="padding:26px 14px;text-align:center;color:var(--text-muted);font-size:0.82rem;">No stops plotted for this day yet.${isAdminNow ? " Tap <strong>＋🏠</strong> above or open <strong>🔐 Admin</strong> to add houses." : ""}</div>`;
  }

  const lats = allPts.map((p) => p.lat);
  const lngs = allPts.map((p) => p.lng);
  const minLat = Math.min(...lats);
  const maxLat = Math.max(...lats);
  const minLng = Math.min(...lngs);
  const maxLng = Math.max(...lngs);
  const cosLat = Math.cos(((minLat + maxLat) / 2) * (Math.PI / 180));

  // Measure real viewport dimensions so Full Screen & mobile use 100% of canvas with ZERO aspect-ratio distortion
  const vpEl = document.getElementById("route-svg-viewport");
  const measuredW = isPrint ? (printOpts.width || 740) : (vpEl && vpEl.clientWidth > 120 ? vpEl.clientWidth : 380);
  const measuredH = isPrint
    ? (printOpts.height || 460)
    : mapFullscreen
    ? Math.max(320, (vpEl && vpEl.clientHeight > 180 ? vpEl.clientHeight : window.innerHeight - 110))
    : Math.max(230, Math.min(300, Math.round(measuredW * 0.62)));
  const W = measuredW;
  const H = measuredH;
  const pad = isPrint ? 36 : 28;

  const spanLng = Math.max((maxLng - minLng) * cosLat, 0.005);
  const spanLat = Math.max(maxLat - minLat, 0.005);
  // Uniform scale preserves exact geographic aspect ratio on both portrait & landscape screens
  const baseScale = Math.min((W - pad * 2) / spanLng, (H - pad * 2) / spanLat);
  const offX = (W - spanLng * baseScale) / 2;
  const offY = (H - spanLat * baseScale) / 2;

  // Semantic Zoom: expands leg distances around center while keeping pin circles & labels constant size
  const project = (lat, lng) => {
    const bx = offX + (lng - minLng) * cosLat * baseScale;
    const by = H - (offY + (lat - minLat) * baseScale);
    return {
      x: W / 2 + (bx - W / 2) * zoomVal + panXVal,
      y: H / 2 + (by - H / 2) * zoomVal + panYVal
    };
  };

  // 1. Subtle Cartographic Background Grid & Compass Rose
  const isLight = !!prefs.lightTheme;
  const gridStroke = isLight ? "rgba(15,23,42,0.06)" : "rgba(148,163,184,0.08)";
  let gridSvg = "";
  for (let gx = 1; gx <= 4; gx++) {
    const x = (W / 5) * gx;
    gridSvg += `<line x1="${x.toFixed(1)}" y1="0" x2="${x.toFixed(1)}" y2="${H}" stroke="${gridStroke}" stroke-width="1" stroke-dasharray="3 4" />`;
  }
  for (let gy = 1; gy <= 3; gy++) {
    const y = (H / 4) * gy;
    gridSvg += `<line x1="0" y1="${y.toFixed(1)}" x2="${W}" y2="${y.toFixed(1)}" stroke="${gridStroke}" stroke-width="1" stroke-dasharray="3 4" />`;
  }
  const compassCol = isLight ? "rgba(15,23,42,0.45)" : "rgba(226,232,240,0.45)";
  const compassBg = isLight ? "rgba(255,255,255,0.75)" : "rgba(6,24,18,0.68)";
  const compassSvg = `
    <g transform="translate(18, ${(H - 18).toFixed(1)})" style="pointer-events:none;">
      <circle cx="0" cy="0" r="11" fill="${compassBg}" stroke="${gridStroke}" stroke-width="1" />
      <polygon points="0,-7 2.8,0 -2.8,0" fill="#F59E0B" opacity="0.85" />
      <polygon points="0,7 2.8,0 -2.8,0" fill="${compassCol}" opacity="0.5" />
      <text x="0" y="-12.5" text-anchor="middle" fill="${compassCol}" font-size="7" font-weight="900" font-family="sans-serif">N</text>
    </g>
  `;

  // 2. Render OTHER (inactive) carol days underneath — clearly visible muted style (theme-aware)
  let otherDaysSvg = "";
  const otherColors = isLight ? ["#64748B", "#475569", "#78716C"] : ["#94A3B8", "#7DD3FC", "#A78BFA"];
  const otherFill = isLight ? "#E2E8F0" : "#1E293B";
  const otherText = isLight ? "#1E293B" : "#E2E8F0";

  otherDayGroups.forEach((group, gIdx) => {
    const col = otherColors[gIdx % otherColors.length];
    const pts = group.houses.map((h) => project(h.lat, h.lng));
    // Light de-overlap on other-day pins too
    for (let pass = 0; pass < 6; pass++) {
      for (let i = 0; i < pts.length; i++) {
        for (let j = i + 1; j < pts.length; j++) {
          const dx = pts[j].x - pts[i].x;
          const dy = pts[j].y - pts[i].y;
          const d = Math.hypot(dx, dy) || 0.01;
          if (d < 15) {
            const push = (15 - d) / 2;
            pts[i].x -= (dx / d) * push;
            pts[i].y -= (dy / d) * push;
            pts[j].x += (dx / d) * push;
            pts[j].y += (dy / d) * push;
            if (mapZoom === 1) {
              pts[i].x = Math.max(12, Math.min(W - 12, pts[i].x));
              pts[i].y = Math.max(12, Math.min(H - 12, pts[i].y));
              pts[j].x = Math.max(12, Math.min(W - 12, pts[j].x));
              pts[j].y = Math.max(12, Math.min(H - 12, pts[j].y));
            }
          }
        }
      }
    }
    let segs = "";
    for (let i = 1; i < pts.length; i++) {
      segs += `<line x1="${pts[i - 1].x.toFixed(1)}" y1="${pts[i - 1].y.toFixed(1)}" x2="${pts[i].x.toFixed(1)}" y2="${pts[i].y.toFixed(1)}" stroke="${col}" stroke-width="1.7" stroke-dasharray="4 3" opacity="0.72" />`;
    }
    let dots = "";
    pts.forEach((p, idx) => {
      const h = group.houses[idx];
      dots += `
        <g style="cursor:pointer;" opacity="0.76" onclick="switchDay('${group.day.id}')">
          <title>${escapeHtml(group.day.label)} • #${idx + 1} ${escapeHtml(h.family_name)} (Tap to switch day)</title>
          <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="7.2" fill="${otherFill}" stroke="${col}" stroke-width="1.5" />
          <text x="${p.x.toFixed(1)}" y="${(p.y + 2.6).toFixed(1)}" text-anchor="middle" fill="${otherText}" font-size="7.5" font-weight="800" font-family="sans-serif">${idx + 1}</text>
        </g>
      `;
    });
    otherDaysSvg += `<g data-day="${group.day.id}">${segs}${dots}</g>`;
  });

  // 2. Project & gently de-overlap ACTIVE (selected) day pins so every stop is crisp and bright
  const projected = computed.map((s) =>
    typeof s.lat === "number" && typeof s.lng === "number" && !Number.isNaN(s.lat) && !Number.isNaN(s.lng)
      ? project(s.lat, s.lng)
      : null
  );

  const valid = projected.filter(Boolean);
  for (let pass = 0; pass < 10; pass++) {
    for (let i = 0; i < valid.length; i++) {
      for (let j = i + 1; j < valid.length; j++) {
        const dx = valid[j].x - valid[i].x;
        const dy = valid[j].y - valid[i].y;
        const d = Math.hypot(dx, dy) || 0.01;
        if (d < 21) {
          const push = (21 - d) / 2;
          valid[i].x -= (dx / d) * push;
          valid[i].y -= (dy / d) * push;
          valid[j].x += (dx / d) * push;
          valid[j].y += (dy / d) * push;
          if (mapZoom === 1) {
            valid[i].x = Math.max(15, Math.min(W - 15, valid[i].x));
            valid[i].y = Math.max(15, Math.min(H - 15, valid[i].y));
            valid[j].x = Math.max(15, Math.min(W - 15, valid[j].x));
            valid[j].y = Math.max(15, Math.min(H - 15, valid[j].y));
          }
        }
      }
    }
  }

  let activeLinesSvg = "";
  let legBadgesSvg = "";
  const santaOnLink =
    !isPrint &&
    liveStatus === "moving" &&
    nextIndex > 0 &&
    Boolean(projected[nextIndex - 1]) &&
    Boolean(projected[nextIndex]);
  const placedBoxes = []; // Track placed label & distance pill boxes for collision avoidance
  const ctrlAvoidBoxes = isPrint
    ? []
    : [
        { x1: W - 122, y1: 0, x2: W, y2: 44 },      // Top-right [＋🏠][🖨️][⛶]
        { x1: W - 168, y1: H - 44, x2: W, y2: H }   // Bottom-right [mi][Aa]|[－][＋]
      ];

  function boxesOverlap(a, b) {
    return a.x1 < b.x2 && a.x2 > b.x1 && a.y1 < b.y2 && a.y2 > b.y1;
  }

  for (let i = 1; i < computed.length; i++) {
    const p1 = projected[i - 1];
    const p2 = projected[i];
    if (!p1 || !p2) continue;
    const stop = computed[i];
    const prevStop = computed[i - 1];
    const isWalk = (stop.distance_label || "").toLowerCase().includes("walk");
    const isDone = prevStop.visited && stop.visited;

    // Extract clean driving miles for this leg (distance_label first, Haversine*1.28 fallback)
    let legMiles = null;
    const miMatch = String(stop.distance_label || "").match(/(\d+(?:\.\d+)?)\s*mi\b/i);
    if (miMatch) {
      legMiles = parseFloat(miMatch[1]);
    } else if (typeof prevStop.lat === "number" && typeof stop.lat === "number") {
      legMiles = window.CarolOptimizer.haversineMiles(prevStop.lat, prevStop.lng, stop.lat, stop.lng) * window.CarolOptimizer.ROAD_CIRCUITY_FACTOR;
    }
    const isLongLeg = !isWalk && typeof legMiles === "number" && legMiles >= 3.0;

    const stroke = isDone
      ? (isLight ? "#059669" : "#34D399")
      : isWalk
      ? (isLight ? "#9333EA" : "#C084FC")
      : isLongLeg
      ? (isLight ? "#D97706" : "#FBBF24")
      : (isLight ? "#0284C7" : "#38BDF8");
    activeLinesSvg += `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${stroke}" stroke-width="6.5" stroke-linecap="round" opacity="0.14" />`;
    activeLinesSvg += `<line x1="${p1.x.toFixed(1)}" y1="${p1.y.toFixed(1)}" x2="${p2.x.toFixed(1)}" y2="${p2.y.toFixed(1)}" stroke="${stroke}" stroke-width="${isLongLeg ? "2.9" : "2.6"}" stroke-linecap="round" ${isWalk ? 'stroke-dasharray="4 3"' : ""} />`;

    // Subtle directional chevron showing route flow (1 -> 2 -> 3) on segments >= 36px
    const segLen = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    if (segLen >= 36) {
      const tPos = mapShowMiles && segLen >= 42 ? 0.72 : 0.56;
      const ax = p1.x + (p2.x - p1.x) * tPos;
      const ay = p1.y + (p2.y - p1.y) * tPos;
      const ang = (Math.atan2(p2.y - p1.y, p2.x - p1.x) * 180) / Math.PI;
      activeLinesSvg += `<polygon points="4.2,0 -2.6,-2.9 -1.2,0 -2.6,2.9" fill="${stroke}" opacity="0.92" transform="translate(${ax.toFixed(1)},${ay.toFixed(1)}) rotate(${ang.toFixed(1)})" />`;
    }

    // Smart collision-safe per-leg distance pill on segments long enough (skip active moving-Santa link)
    const minSegForMiles = isPrint ? 34 : 42;
    if (showMilesVal && !(santaOnLink && i === nextIndex) && segLen >= minSegForMiles && (isWalk || typeof legMiles === "number")) {
      const mx = (p1.x + p2.x) / 2;
      const my = (p1.y + p2.y) / 2;
      if (mx > 20 && mx < W - 18 && my > 16 && my < H - 14) {
        const badgeText = isWalk ? "🚶" : `${legMiles < 10 ? legMiles.toFixed(1) : Math.round(legMiles)} mi`;
        const bw = (isWalk ? 18 : Math.max(30, badgeText.length * 4.8 + 9)) * uiScale;
        const bh = 13 * uiScale;
        const box = { x1: mx - bw / 2, y1: my - bh / 2, x2: mx + bw / 2, y2: my + bh / 2 };

        let collides = ctrlAvoidBoxes.some((cb) => boxesOverlap(box, cb));
        if (!collides) {
          for (const op of valid) {
            if (boxesOverlap(box, { x1: op.x - 12, y1: op.y - 12, x2: op.x + 12, y2: op.y + 12 })) {
              collides = true;
              break;
            }
          }
        }
        if (!collides) {
          for (const pb of placedBoxes) {
            if (boxesOverlap(box, pb)) {
              collides = true;
              break;
            }
          }
        }

        if (!collides) {
          placedBoxes.push(box);
          const bgFill = isLight
            ? (isLongLeg ? "rgba(254,243,199,0.95)" : "rgba(255,255,255,0.92)")
            : (isLongLeg ? "rgba(69,26,3,0.9)" : "rgba(4,14,11,0.86)");
          const txtFill = isLight
            ? (isLongLeg ? "#92400E" : "#0F172A")
            : (isLongLeg ? "#FDE68A" : "#E2E8F0");
          legBadgesSvg += `
            <g style="pointer-events:none;">
              <rect x="${box.x1.toFixed(1)}" y="${box.y1.toFixed(1)}" width="${bw.toFixed(1)}" height="${bh.toFixed(1)}" rx="${(6.5 * uiScale).toFixed(1)}" fill="${bgFill}" stroke="${stroke}" stroke-width="1" />
              <text x="${mx.toFixed(1)}" y="${(my + 2.7 * uiScale).toFixed(1)}" text-anchor="middle" fill="${txtFill}" font-size="${(7.6 * uiScale).toFixed(1)}" font-weight="800" font-family="sans-serif">${badgeText}</text>
            </g>
          `;
        }
      }
    }
  }

  let activePinsSvg = "";
  let labelsSvg = "";

  computed.forEach((s, idx) => {
    const p = projected[idx];
    if (!p) return;
    const isCur = idx === nextIndex;
    const fill = s.visited
      ? "#059669"
      : isCur
      ? "#F59E0B"
      : s.isLast
      ? "#DC2626"
      : (isLight ? "#0284C7" : "#0B251D");
    const stroke = s.visited
      ? (isLight ? "#047857" : "#6EE7B7")
      : isCur
      ? (isLight ? "#B45309" : "#FFFFFF")
      : s.isLast
      ? (isLight ? "#991B1B" : "#FCA5A5")
      : (isLight ? "#0369A1" : "#38BDF8");
    activePinsSvg += `
      <g style="cursor:pointer;" onclick="selectMapPin('${s.id}')">
        <title>#${idx + 1} ${escapeHtml(s.family_name)} — ${escapeHtml(s.address)}</title>
        ${
          isCur && !isPrint && !santaOnLink
            ? renderMapSantaNodeSvg(p.x, p.y)
            : `${isCur ? `<circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${(15.5 * uiScale).toFixed(1)}" fill="rgba(245,158,11,0.3)" />` : ""}
               <circle cx="${p.x.toFixed(1)}" cy="${p.y.toFixed(1)}" r="${((isCur ? 11.2 : 9.6) * uiScale).toFixed(1)}" fill="${fill}" stroke="${stroke}" stroke-width="${(2 * Math.min(1.25, uiScale)).toFixed(1)}" />
               <text x="${p.x.toFixed(1)}" y="${(p.y + 3.4 * uiScale).toFixed(1)}" text-anchor="middle" fill="${isCur ? "#000" : "#FFF"}" font-size="${(9.5 * uiScale).toFixed(1)}" font-weight="900" font-family="sans-serif">${idx + 1}</text>`
        }
      </g>
    `;

    // Smart 8-Position Collision-Avoiding Label Placement
    if (showLabelsVal && p.x > -30 && p.x < W + 30 && p.y > -20 && p.y < H + 20) {
      const shortLabel = (s.family_name || "").replace(/\s+and\s+/i, " & ").trim();
      const lw = Math.min(130 * uiScale, Math.max(36 * uiScale, shortLabel.length * 5.2 * uiScale + 8 * uiScale));
      const lh = 14 * uiScale;
      const rOff = 14 * uiScale;

      const candidates = [
        { tx: p.x + rOff, ty: p.y + 3 * uiScale, anchor: "start", x1: p.x + rOff - 2 * uiScale, y1: p.y - 7 * uiScale },
        { tx: p.x - rOff, ty: p.y + 3 * uiScale, anchor: "end", x1: p.x - rOff - lw + 2 * uiScale, y1: p.y - 7 * uiScale },
        { tx: p.x, ty: p.y - rOff - 2 * uiScale, anchor: "middle", x1: p.x - lw / 2, y1: p.y - rOff - lh },
        { tx: p.x, ty: p.y + rOff + 9 * uiScale, anchor: "middle", x1: p.x - lw / 2, y1: p.y + rOff - 1 * uiScale },
        { tx: p.x + rOff, ty: p.y - 11 * uiScale, anchor: "start", x1: p.x + rOff - 2 * uiScale, y1: p.y - 21 * uiScale },
        { tx: p.x + rOff, ty: p.y + 17 * uiScale, anchor: "start", x1: p.x + rOff - 2 * uiScale, y1: p.y + 7 * uiScale },
        { tx: p.x - rOff, ty: p.y - 11 * uiScale, anchor: "end", x1: p.x - rOff - lw + 2 * uiScale, y1: p.y - 21 * uiScale },
        { tx: p.x - rOff, ty: p.y + 17 * uiScale, anchor: "end", x1: p.x - rOff - lw + 2 * uiScale, y1: p.y + 7 * uiScale }
      ];

      let bestCand = candidates[0];
      let bestScore = Infinity;

      for (const c of candidates) {
        const box = { x1: c.x1, y1: c.y1, x2: c.x1 + lw, y2: c.y1 + lh };
        let score = 0;

        // Penalize going off-canvas or overlapping corner map controls
        if (box.x1 < 4 || box.x2 > W - 4 || box.y1 < 4 || box.y2 > H - 4) score += 45;
        if (ctrlAvoidBoxes.some((cb) => boxesOverlap(box, cb))) score += 60;

        // Heavy penalty for overlapping any already-placed label
        for (const pb of placedBoxes) {
          if (boxesOverlap(box, pb)) score += 100;
        }
        // Heavy penalty for overlapping any active pin circle
        for (const op of valid) {
          const pinBox = { x1: op.x - 11 * uiScale, y1: op.y - 11 * uiScale, x2: op.x + 11 * uiScale, y2: op.y + 11 * uiScale };
          if (boxesOverlap(box, pinBox)) score += 80;
        }

        if (score < bestScore) {
          bestScore = score;
          bestCand = { ...c, box };
        }
      }

      placedBoxes.push(bestCand.box);
      const pillBg = isLight ? "rgba(248,250,252,0.88)" : "rgba(4,14,11,0.84)";
      const pillBorder = isLight ? "rgba(100,116,139,0.45)" : "rgba(56,189,248,0.4)";
      const txtCol = isLight ? "#0F172A" : "#F8FAFC";
      labelsSvg += `
        <g style="pointer-events:none;">
          <rect x="${bestCand.box.x1.toFixed(1)}" y="${bestCand.box.y1.toFixed(1)}" width="${lw.toFixed(1)}" height="${lh.toFixed(1)}" rx="${(4 * uiScale).toFixed(1)}" fill="${pillBg}" stroke="${pillBorder}" stroke-width="0.8" />
          <text x="${bestCand.tx.toFixed(1)}" y="${bestCand.ty.toFixed(1)}" text-anchor="${bestCand.anchor}" fill="${txtCol}" font-size="${(8.4 * uiScale).toFixed(1)}" font-weight="800" font-family="sans-serif">${escapeHtml(shortLabel)}</text>
        </g>
      `;
    }
  });

  // Live "You Are Here" blue pulsing GPS dot when Near Me is active
  let userDotSvg = "";
  if (userCoords && typeof userCoords.lat === "number" && typeof userCoords.lng === "number") {
    const up = project(userCoords.lat, userCoords.lng);
    userDotSvg = `
      <g>
        <title>Your Current Location</title>
        <circle cx="${up.x.toFixed(1)}" cy="${up.y.toFixed(1)}" r="11" fill="rgba(56,189,248,0.28)" />
        <circle cx="${up.x.toFixed(1)}" cy="${up.y.toFixed(1)}" r="5" fill="#38BDF8" stroke="#FFFFFF" stroke-width="2" />
      </g>
    `;
  }

  const svgDefs = isPrint
    ? ""
    : `<defs><filter id="pinShadow" x="-30%" y="-30%" width="160%" height="160%"><feDropShadow dx="0" dy="1.4" stdDeviation="1.6" flood-color="#000000" flood-opacity="0.38" /></filter></defs>`;
  let movingSantaSvg = "";
  if (santaOnLink) {
    const pPrev = projected[nextIndex - 1];
    const pNext = projected[nextIndex];
    const dx = pNext.x - pPrev.x;
    const dy = pNext.y - pPrev.y;
    const segLen = Math.hypot(dx, dy);
    const sx = (pPrev.x + pNext.x) / 2;
    const sy = (pPrev.y + pNext.y) / 2;
    const destStop = computed[nextIndex];
    const reduceMotion =
      typeof window !== "undefined" &&
      window.matchMedia &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;

    if (!reduceMotion && segLen >= 26) {
      const ux = dx / (segLen || 1);
      const uy = dy / (segLen || 1);
      // Perpendicular unit vector for subtle side-by-side carolers trailing behind Santa
      const px = -uy;
      const py = ux;
      const x1 = (pPrev.x + dx * 0.20).toFixed(1);
      const y1 = (pPrev.y + dy * 0.20).toFixed(1);
      const x2 = (pPrev.x + dx * 0.80).toFixed(1);
      const y2 = (pPrev.y + dy * 0.80).toFixed(1);
      const activeFlowLine = `<line class="map-active-link-flow" x1="${pPrev.x.toFixed(1)}" y1="${pPrev.y.toFixed(1)}" x2="${pNext.x.toFixed(1)}" y2="${pNext.y.toFixed(1)}" stroke="#F5C542" stroke-width="2.6" stroke-linecap="round" stroke-dasharray="5 7" />`;
      // Compact Carol Team trailing right behind Santa along (-ux, -uy)
      const carolTeamSvg =
        segLen >= 34
          ? `
            <g class="map-carol-team">
              <circle cx="${(-ux * 12 + px * 3.5).toFixed(1)}" cy="${(-uy * 12 + py * 3.5).toFixed(1)}" r="3.4" fill="#10B981" stroke="#FEF3C7" stroke-width="1.1" />
              <circle cx="${(-ux * 15 - px * 3.2).toFixed(1)}" cy="${(-uy * 15 - py * 3.2).toFixed(1)}" r="3.1" fill="#F59E0B" stroke="#FEF3C7" stroke-width="1.0" />
              <text x="${(-ux * 11).toFixed(1)}" y="${(-uy * 11 - 6.5).toFixed(1)}" text-anchor="middle" fill="#FDE68A" font-size="8.5" font-weight="900">♪</text>
            </g>
          `
          : "";
      movingSantaSvg = `
        ${activeFlowLine}
        <g class="map-santa-on-link" style="cursor:pointer;" onclick="selectMapPin('${destStop.id}')">
          <title>🛷 Santa &amp; Carol Team moving to #${nextIndex + 1} ${escapeHtml(destStop.family_name)}</title>
          <g transform="translate(${x1}, ${y1})">
            <animateTransform attributeName="transform" type="translate" from="${x1} ${y1}" to="${x2} ${y2}" dur="9.6s" repeatCount="indefinite" />
            <animate attributeName="opacity" values="0.25;1;1;0.25" keyTimes="0;0.10;0.90;1" dur="9.6s" repeatCount="indefinite" />
            ${carolTeamSvg}
            ${renderMapSantaNodeSvg(0, 0, false)}
          </g>
        </g>
      `;
    } else {
      movingSantaSvg = `
        <g class="map-santa-on-link" style="cursor:pointer;" onclick="selectMapPin('${destStop.id}')">
          <title>🛷 Santa is moving to #${nextIndex + 1} ${escapeHtml(destStop.family_name)}</title>
          ${renderMapSantaNodeSvg(sx, sy, false)}
        </g>
      `;
    }
  }

  const pinsLayer = isPrint ? `<g>${activePinsSvg}</g>` : `<g filter="url(#pinShadow)">${activePinsSvg}${movingSantaSvg}</g>`;
  return `<svg viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" style="display:block;width:100%;height:${!isPrint && mapFullscreen ? "100%" : "auto"};" role="img" aria-label="Multi-day offline route map">${svgDefs}${gridSvg}${otherDaysSvg}${activeLinesSvg}${legBadgesSvg}${pinsLayer}${labelsSvg}${userDotSvg}${compassSvg}</svg>`;
}

// ---------- Soft Notification Chime (Broadcast Alerts Only) ----------

function playSoftChime() {
  try {
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    [523.25, 659.25, 783.99].forEach((freq, i) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = "sine";
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.14, ctx.currentTime + i * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + i * 0.16 + 0.35);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(ctx.currentTime + i * 0.16);
      osc.stop(ctx.currentTime + i * 0.16 + 0.36);
    });
  } catch (e) {}
  if (navigator.vibrate) navigator.vibrate([180, 90, 180]);
}

// Guarded async cleanup for expired pinned banner (never mutates DB inside render())
async function expirePinnedBannerIfNeeded() {
  if (!wardPayload || !wardPayload.ward_settings || expiredBannerSyncInFlight) return;
  const parsed = parsePinnedBanner(wardPayload.ward_settings.instructions_banner);
  if (!parsed.expired) return;
  wardPayload.ward_settings.instructions_banner = "";
  localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
  if (isCoordinatorActive() && sbClient) {
    expiredBannerSyncInFlight = true;
    try {
      await enqueueWrite(async () => {
        await callRpcWithRetry("admin_save_ward_settings", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_settings: buildSafeWardSettingsPayload({ instructions_banner: "" })
        }, { maxAttempts: 2, timeoutMs: 8000 });
      });
    } finally {
      expiredBannerSyncInFlight = false;
    }
  }
}

function toggleCompletedAccordion() {
  completedExpanded = !completedExpanded;
  render();
}

function renderCoordSaveStatusHtml() {
  if (!isCoordinatorActive()) return "";
  const st = coordSaveState.status;
  if (st === "saving") {
    return `<div id="coord-save-status" class="coord-save-status saving" role="status" aria-live="polite">⏳ Syncing update to all ward phones…</div>`;
  }
  if (st === "saved" && coordSaveState.savedAtMs && Date.now() - coordSaveState.savedAtMs < 60000) {
    const t = formatClockFromMs(coordSaveState.savedAtMs);
    return `<div id="coord-save-status" class="coord-save-status saved" role="status" aria-live="polite">✅ Saved &amp; sent to all phones • ${escapeHtml(t)}</div>`;
  }
  if (st === "error") {
    return `
      <div id="coord-save-status" class="coord-save-status error" role="alert">
        <span>⚠️ ${escapeHtml(coordSaveState.message || "Not saved — Weak signal or server busy")}</span>
        ${coordSaveState.retryOp ? `<button type="button" class="coord-recovery-btn" onclick="retryPendingCoordinatorOp()">↻ Retry Save</button>` : ""}
      </div>
    `;
  }
  if (st === "auth_expired") {
    return `
      <div id="coord-save-status" class="coord-save-status error" role="alert">
        <span>🔒 Coordinator session expired — enter PIN to save</span>
        <button type="button" class="coord-recovery-btn" onclick="openCoordinatorUnlockModal(false)">🔓 Unlock</button>
      </div>
    `;
  }
  return `<div id="coord-save-status" class="coord-save-status" role="status" aria-live="polite"></div>`;
}

// ---------- Main Dashboard Render ----------

function render() {
  applyUiPrefs();
  updateWardHeaderLabels();
  if (!wardPayload) return;

  const settings = wardPayload.ward_settings || {};
  const bannerEl = document.getElementById("ward-instructions-banner");
  const controlsEl = document.getElementById("pinned-banner-controls");
  const expiryEl = document.getElementById("ward-instructions-expiry");
  const parsedBanner = parsePinnedBanner(settings.instructions_banner);
  const isCoordUnlocked = isCoordinatorActive();

  if (parsedBanner.expired) {
    settings.instructions_banner = "";
    localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
    expirePinnedBannerIfNeeded();
  }

  if (parsedBanner.text) {
    document.getElementById("ward-instructions-text").textContent = `📌 ${parsedBanner.text}`;
    if (controlsEl) {
      controlsEl.style.display = isCoordUnlocked ? "inline-flex" : "none";
    }
    if (expiryEl) {
      if (isCoordUnlocked && parsedBanner.expiresAtMs) {
        const remMins = Math.max(1, Math.ceil((parsedBanner.expiresAtMs - Date.now()) / 60000));
        expiryEl.textContent = `Hides in ${formatDriveDuration(remMins)}`;
        expiryEl.title = `Auto-clears at ${minutesToTimeStr(new Date(parsedBanner.expiresAtMs).getHours() * 60 + new Date(parsedBanner.expiresAtMs).getMinutes())}`;
        expiryEl.style.display = "inline";
      } else {
        expiryEl.style.display = "none";
      }
    }
    bannerEl.classList.add("visible");
    schedulePinnedBannerExpiry(parsedBanner.expiresAtMs);
  } else {
    bannerEl.classList.remove("visible");
    if (controlsEl) controlsEl.style.display = "none";
    if (expiryEl) expiryEl.style.display = "none";
    schedulePinnedBannerExpiry(null);
  }

  const days = getDays();
  const switcherEl = document.getElementById("day-switcher");
  if (days.length <= 1) {
    switcherEl.classList.add("hidden");
  } else {
    switcherEl.classList.remove("hidden");
    switcherEl.innerHTML = days
      .map((d) => {
        const dHouses = getDayHouses(d.id);
        const doneCnt = dHouses.filter((h) => h.visited).length;
        const sub = doneCnt > 0 ? `${doneCnt}/${dHouses.length} Done` : `${minutesToTimeStr(timeStrToMinutes(d.start_time))} • ${dHouses.length}`;
        return `
          <button class="day-tab ${d.id === activeDayId ? "active" : ""}" onclick="switchDay('${d.id}')">
            <span class="day-tab-title">🎄 ${escapeHtml(d.label)}</span>
            <span class="day-tab-sub">${sub}</span>
          </button>
        `;
      })
      .join("");
  }

  const activeDay = days.find((d) => d.id === activeDayId) || days[0] || null;
  const houses = activeDay ? getDayHouses(activeDay.id) : [];
  const { computed, totalTravelMins, totalBufferMins, bufferMins, totalCarolMins, totalMiles, isLiveAnchored, scheduleDeltaMins } = calculateSchedule(activeDay, houses);
  const totalTransitionMins = totalTravelMins + totalBufferMins;
  const liveState = resolveDayLiveState(activeDay, computed, settings);
  const renderNowMs = getAdjustedNowMs();
  const renderNowMins = msToDayRelativeMins(renderNowMs, renderNowMs);

  const seasonName = wardPayload.active_season ? wardPayload.active_season.name : "Christmas Carol";
  document.getElementById("header-subtitle").textContent = activeDay
    ? `${seasonName} • ${activeDay.label} • Gather ${minutesToTimeStr(timeStrToMinutes(activeDay.start_time))}`
    : `${seasonName} • No carol days configured yet`;

  const completedStops = computed.filter((s) => s.visited);
  const upcomingStops = computed.filter((s) => !s.visited);
  const currentStop =
    (liveState.stopId ? upcomingStops.find((s) => s.id === liveState.stopId) : null) ||
    upcomingStops[0] ||
    null;
  const remainingAfterCurrent = currentStop
    ? upcomingStops.filter((s) => s.id !== currentStop.id)
    : upcomingStops;
  const upNextStop = remainingAfterCurrent[0] || null;
  const finalStop = computed[computed.length - 1] || null;
  lastRenderedLiveEtaSig =
    isLiveAnchored && activeDay
      ? `${activeDay.id}|${currentStop ? `${currentStop.arrivalMins}:${currentStop.departureMins}` : ""}|${finalStop ? finalStop.arrivalMins : ""}`
      : "";

  const totalExpectedMins = finalStop
    ? (computed.length > 1 ? totalTransitionMins + totalCarolMins - (finalStop.duration || 0) : totalCarolMins)
    : 0;
  const defaultVisitMinsDisplay = (activeDay && activeDay.avg_visit_mins) || ((wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.default_visit_mins) || 20);
  document.getElementById("metric-progress").innerHTML = `${completedStops.length} / ${computed.length} <span class="metric-sub metric-chip-house" title="Default time per house">${SVG_ICO_HOUSE}${defaultVisitMinsDisplay}m</span>`;
  document.getElementById("metric-dinner-eta").innerHTML = finalStop
    ? isLiveAnchored && !finalStop.visited
      ? `${finalStop.arrivalFormatted} <span class="metric-sub">(${formatDriveDuration(Math.max(0, finalStop.arrivalMins - renderNowMins))} left)</span>`
      : `${finalStop.arrivalFormatted} <span class="metric-sub">(${formatDriveDuration(totalExpectedMins)})</span>`
    : "--:--";
  document.getElementById("metric-ratios").innerHTML = `${formatDriveDuration(totalTransitionMins)} (${totalMiles.toFixed(1)} mi)${bufferMins > 0 ? ` <span class="metric-sub metric-chip-group" title="Group get-down & get-in buffer between houses">${SVG_ICO_GROUP}${bufferMins}m</span>` : ""}`;
  document.getElementById("progress-fill").style.width = `${computed.length ? (completedStops.length / computed.length) * 100 : 0}%`;

  const mapAddBtn = document.getElementById("btn-map-add-house");
  if (mapAddBtn) {
    mapAddBtn.style.display = isCoordUnlocked ? "grid" : "none";
  }

  // Snapshot Map + In-Map Day Switcher + Chunked Multi-Stop Google Maps Legs
  const mapDaySwitcher = document.getElementById("map-day-switcher");
  if (mapDaySwitcher) {
    if (days.length <= 1) {
      mapDaySwitcher.classList.add("hidden");
      mapDaySwitcher.innerHTML = "";
    } else {
      mapDaySwitcher.classList.remove("hidden");
      mapDaySwitcher.innerHTML = days
        .map((d) => {
          const dHouses = getDayHouses(d.id);
          const dSched = calculateSchedule(d, dHouses, { live: false });
          const stopWord = dHouses.length === 1 ? "stop" : "stops";
          return `
            <button class="map-day-pill ${d.id === activeDayId ? "active" : ""}" onclick="switchDay('${d.id}')">
              <span class="map-day-pill-top">
                <span class="map-day-title">🎄 ${escapeHtml(d.label)}</span>
                <span class="map-day-stops">${dHouses.length} ${stopWord}</span>
              </span>
              <span class="map-day-pill-meta">🚗 ${dSched.totalMiles.toFixed(1)} mi · ${formatDriveDuration(dSched.totalTravelMins + dSched.totalBufferMins)}</span>
            </button>
          `;
        })
        .join("");
    }
  }
  const mapStatsHud = document.getElementById("map-stats-hud");
  if (mapStatsHud) {
    if (!computed.length || days.length > 1) {
      mapStatsHud.classList.add("hidden");
      mapStatsHud.textContent = "";
    } else {
      mapStatsHud.classList.remove("hidden");
      mapStatsHud.textContent = `🚗 ${totalMiles.toFixed(1)} mi · ${formatDriveDuration(totalTransitionMins)}`;
    }
  }
  document.getElementById("snapshot-miles-label").textContent = `• ${totalMiles.toFixed(1)} mi • ${computed.length} stops`;
  document.getElementById("route-svg-container").innerHTML = renderOfflineRouteSvg(computed, currentStop ? currentStop.index : -1, null, liveState.status);
  initRouteMapPanHandlers();
  const mapLegs = window.CarolOptimizer.buildChunkedGoogleMapsLegs(computed, 9);
  document.getElementById("snapshot-map-links").innerHTML = mapLegs
    .map((l) => `<a class="map-leg-btn" href="${l.url}" target="_blank" rel="noopener">${escapeHtml(l.label)}</a>`)
    .join("");

  // Zone A — LIVE NOW Hero Stage (Two-State Santa: Dancing at Home <-> Moving to Next House)
  const heroEl = document.getElementById("hero-spotlight");
  const isBusySaving = coordSaveState.status === "saving";
  const justUpdatedCls = Date.now() < justUpdatedHeroUntilMs ? " hero-just-updated" : "";

  if (!computed.length) {
    heroEl.innerHTML = `
      <section class="hero-card">
        <div class="hero-family">No houses scheduled yet</div>
        <div class="hero-address">Ward Coordinators can tap 🔒 to unlock and import houses or clone last year's season.</div>
      </section>
    `;
  } else if (currentStop) {
    const isAtHome = liveState.status === "at_home";
    const navUrl = getNavUrl(currentStop.address, currentStop.lat, currentStop.lng);
    const isWalk = (currentStop.distance_label || "").toLowerCase().includes("walk");
    const callHtml = currentStop.phone
      ? `<a class="footer-chip" href="tel:${escapeHtml(currentStop.phone.replace(/[^\d+]/g, ""))}">📞 Call Host</a>`
      : "";
    const lastVisited = completedStops.length ? completedStops[completedStops.length - 1] : null;

    const stopCounterText = isEndStop(currentStop)
      ? `Final Stop • #${currentStop.index + 1} of ${computed.length}`
      : `Stop #${currentStop.index + 1} of ${computed.length}`;

    let stageHtml = "";
    let bodyEyebrow = "";
    let metaPillsHtml = "";
    const pacePillHtml = isLiveAnchored
      ? scheduleDeltaMins >= 3
        ? `<span class="hero-meta-pill pace-behind">⏱️ ${scheduleDeltaMins}m behind</span>`
        : scheduleDeltaMins <= -3
        ? `<span class="hero-meta-pill pace-ahead">⚡ ${Math.abs(scheduleDeltaMins)}m ahead</span>`
        : `<span class="hero-meta-pill pace-ok">✅ On schedule</span>`
      : "";

    if (isAtHome) {
      const arrivedClock = liveState.arrivedAtMs ? formatClockFromMs(liveState.arrivedAtMs) : "";
      const staySub = arrivedClock
        ? `🎶 Arrived ${arrivedClock} • ~${currentStop.duration}m carol`
        : `🎶 Caroling here now • ~${currentStop.duration}m stay`;
      stageHtml = `
        <div class="hero-stage hero-stage-dancing">
          <div class="hero-stage-top">
            <span class="hero-live-pill dancing"><span class="live-dot-pulse" aria-hidden="true"></span>LIVE • AT THIS HOME</span>
            <span class="hero-stop-counter">${stopCounterText}</span>
          </div>
          <div class="hero-stage-dancing-row">
            ${renderDancingSantaSceneSvg()}
            <div class="hero-stage-copy">
              <div class="hero-stage-headline">Santa is dancing at this home!</div>
              <div class="hero-stage-sub">${escapeHtml(staySub)}</div>
            </div>
          </div>
        </div>
      `;
      bodyEyebrow = `<div class="hero-kicker dancing">CAROLING NOW AT</div>`;
      metaPillsHtml = `
        <div class="hero-meta-pills">
          <span class="hero-meta-pill">🕒 ${isEndStop(currentStop) ? `Arrived ~${currentStop.arrivalFormatted}` : `${currentStop.arrivalFormatted} – ${currentStop.departureFormatted}`}</span>
          ${isEndStop(currentStop) ? `<span class="hero-meta-pill gold">🍽️ Final / Dinner Stop</span>` : `<span class="hero-meta-pill">🏠 ~${currentStop.duration}m visit</span>`}
          ${pacePillHtml}
        </div>
      `;
    } else {
      const movingHeadline =
        completedStops.length === 0
          ? "Santa is heading to Stop #1!"
          : isEndStop(currentStop)
          ? "Santa is moving to the Final Stop!"
          : "Santa is moving to next house!";
      const movingSub = lastVisited
        ? `Just visited #${lastVisited.index + 1} ${lastVisited.family_name} • Heading here now`
        : `Gather at ${minutesToTimeStr(timeStrToMinutes(activeDay.start_time))} • Get ready!`;

      maybeLoadWardWeather(computed);
      stageHtml = `
        <div class="hero-stage hero-stage-moving">
          <div class="hero-stage-top">
            <span class="hero-live-pill moving"><span class="live-dot-pulse" aria-hidden="true"></span>LIVE • ON THE WAY</span>
            <span class="hero-stop-counter">${stopCounterText}</span>
          </div>
          <div id="hero-moving-track-host">${renderMovingSleighSceneSvg()}</div>
          <div class="hero-stage-headline">${escapeHtml(movingHeadline)}</div>
          <div class="hero-stage-sub">${escapeHtml(movingSub)}</div>
        </div>
      `;
      bodyEyebrow = `<div class="hero-kicker moving">HEADING TO</div>`;
      const driveTxt =
        currentStop.index === 0
          ? `Gather ${currentStop.arrivalFormatted}`
          : isWalk
          ? `🚶 ${currentStop.distance_label || `${currentStop.driveFromPrev}m walk`}`
          : `🚗 ${currentStop.driveFromPrev}m drive${currentStop.distance_label ? ` • ${currentStop.distance_label.replace(/\s*drive$/i, "")}` : ""}`;
      metaPillsHtml = `
        <div class="hero-meta-pills">
          <span class="hero-meta-pill gold">🕒 Est. Arrival ${escapeHtml(currentStop.arrivalFormatted)}</span>
          <span class="hero-meta-pill">${escapeHtml(driveTxt)}</span>
          ${pacePillHtml}
        </div>
      `;
    }

    // Strict Role Separation: Ward Members see clean Navigate CTA; Coordinators see unmistakable 2-step Dock
    let actionsHtml = "";
    if (isCoordUnlocked) {
      if (isAtHome) {
        const departLabel = isEndStop(currentStop)
          ? "🎉 Finish Final Stop"
          : upNextStop
          ? "🛷 Moving to Next House"
          : "🎉 Finish Caroling";
        const departHint = upNextStop
          ? `Marks this home visited & moves Santa to #${upNextStop.index + 1} ${upNextStop.family_name}`
          : "Marks tonight's final home complete for everyone";
        actionsHtml = `
          <div class="hero-coord-dock">
            <div class="hero-coord-dock-label">🔐 COORDINATOR STEP 2 OF 2</div>
            <button
              type="button"
              id="btn-coord-primary-live"
              class="btn-hero-primary btn-hero-moving"
              ${isBusySaving ? "disabled" : ""}
              onclick="setCarolsLiveAction('departed', '${activeDay.id}', '${currentStop.id}')"
            >${isBusySaving ? "⏳ Saving to server…" : departLabel}</button>
            <div class="hero-coord-hint">${escapeHtml(departHint)}</div>
            <div class="hero-coord-secondary">
              <a class="btn-hero-sec nav" href="${navUrl}" target="_blank" rel="noopener">${isWalk ? "🚶 Walk" : "🧭 Navigate"}</a>
              <button
                type="button"
                class="btn-hero-sec undo"
                ${isBusySaving ? "disabled" : ""}
                onclick="setCarolsLiveAction('revert_arrived', '${activeDay.id}', '${currentStop.id}')"
              >↩ Not Arrived Yet</button>
            </div>
            ${renderCoordSaveStatusHtml()}
          </div>
        `;
      } else {
        const canSkip = !currentStop.isLast && currentStop.stop_role !== "END";
        actionsHtml = `
          <div class="hero-coord-dock">
            <div class="hero-coord-dock-label">🔐 COORDINATOR STEP 1 OF 2</div>
            <button
              type="button"
              id="btn-coord-primary-live"
              class="btn-hero-primary btn-hero-arrived"
              ${isBusySaving ? "disabled" : ""}
              onclick="setCarolsLiveAction('arrived', '${activeDay.id}', '${currentStop.id}')"
            >${isBusySaving ? "⏳ Saving to server…" : "🎅 Arrived at Home"}</button>
            <div class="hero-coord-hint">Tap when Santa arrives — shows "Santa is dancing at this home" for everyone</div>
            <div class="hero-coord-secondary ${canSkip ? "triple" : ""}">
              <a class="btn-hero-sec nav" href="${navUrl}" target="_blank" rel="noopener">${isWalk ? "🚶 Walk" : "🧭 Navigate"}</a>
              <button type="button" class="btn-hero-sec headsup" onclick="sendHostHeadsUp('${currentStop.id}')">📲 Heads-Up</button>
              ${
                canSkip
                  ? `<button type="button" class="btn-hero-sec skip" ${isBusySaving ? "disabled" : ""} onclick="skipHouseForLater('${currentStop.id}')">⏭️ Skip / Later</button>`
                  : ""
              }
            </div>
            ${renderCoordSaveStatusHtml()}
          </div>
        `;
      }
    } else {
      actionsHtml = `
        <div class="hero-member-actions">
          <a class="btn-hero-primary btn-go-primary" href="${navUrl}" target="_blank" rel="noopener">${isWalk ? "🚶 Walk to This Home" : "🧭 Navigate to This Home"}</a>
        </div>
      `;
    }

    // Calm Up-Next preview strip (shown when Santa is dancing at home; NO sleigh animation here!)
    const upNextHtml =
      isAtHome && upNextStop
        ? `<div class="up-next-strip calm"><span class="up-next-label">⏭️ <strong>Coming Up Next (#${upNextStop.index + 1}):</strong> ${escapeHtml(upNextStop.family_name)}</span><span class="up-next-eta">ETA ${escapeHtml(upNextStop.arrivalFormatted)}</span></div>`
        : "";

    heroEl.innerHTML = `
      <section class="hero-card ${isAtHome ? "state-dancing" : "state-moving"}${justUpdatedCls}" id="card-${currentStop.id}">
        ${stageHtml}
        <div class="hero-body">
          ${bodyEyebrow}
          <div class="hero-family">${escapeHtml(currentStop.family_name)}</div>
          <div class="hero-address" onclick="copyText('${escapeJs(currentStop.address)}', 'Address copied!')">📍 ${escapeHtml(currentStop.address)}</div>
          ${metaPillsHtml}
          ${currentStop.notes ? `<div class="hero-notes">${escapeHtml(currentStop.notes)}</div>` : ""}
          ${callHtml ? `<div style="display:flex;gap:6px;flex-wrap:wrap;margin-bottom:10px;">${callHtml}</div>` : ""}
          ${actionsHtml}
          ${upNextHtml}
        </div>
      </section>
    `;
  } else {
    heroEl.innerHTML = `
      <section class="hero-card state-complete${justUpdatedCls}">
        <div class="hero-stage hero-stage-dancing">
          <div class="hero-stage-dancing-row">
            ${renderDancingSantaSceneSvg()}
            <div class="hero-stage-copy">
              <div class="hero-stage-headline">🎉 ${escapeHtml(activeDay.label)} Complete!</div>
              <div class="hero-stage-sub">${completedStops.length} of ${computed.length} homes blessed • Merry Christmas!</div>
            </div>
          </div>
        </div>
        <div class="hero-body">
          <div class="hero-address" style="margin-bottom:0;">Thank you to everyone in ${escapeHtml(CFG.WARDS[activeWardId].full)} for a joyful Christmas Carol! 🎄✨</div>
          ${renderCoordSaveStatusHtml()}
        </div>
      </section>
    `;
  }

  // Search filter
  const matches = (s) =>
    !searchQuery ||
    s.family_name.toLowerCase().includes(searchQuery) ||
    s.address.toLowerCase().includes(searchQuery) ||
    (s.notes || "").toLowerCase().includes(searchQuery);

  // Zone B — COMING UP NEXT (Zero duplication of currentStop unless searching!)
  const upcomingPool = searchQuery ? upcomingStops : remainingAfterCurrent;
  const fUpcoming = upcomingPool.filter(matches);
  const fCompleted = completedStops.filter(matches);

  const upcomingHeading = searchQuery
    ? `Matching Houses (${fUpcoming.length})`
    : `Coming Up Next (${fUpcoming.length})`;

  document.getElementById("upcoming-section").innerHTML = fUpcoming.length
    ? `<div class="section-heading">${upcomingHeading}</div>` +
      fUpcoming
        .map((s) => {
          const isCur = currentStop && s.id === currentStop.id;
          const navUrl = getNavUrl(s.address, s.lat, s.lng);
          const isWalk = (s.distance_label || "").toLowerCase().includes("walk");
          const miOnlyMatch = String(s.distance_label || "").match(/(\d+(?:\.\d+)?\s*mi)\b/i);
          const legTotalMins = (Number(s.driveFromPrev) || 0) + (Number(s.bufferFromPrev) || 0);
          const roadPct = legTotalMins > 0 ? Math.round(((Number(s.driveFromPrev) || 0) / legTotalMins) * 100) : 100;
          const bufPct = 100 - roadPct;
          const stopNum = s.index + 1;
          const legAriaLabel = `Trip to stop ${stopNum}: ${s.driveFromPrev} min${miOnlyMatch ? `, ${miOnlyMatch[1]}` : ""}${s.bufferFromPrev > 0 ? `, plus ${s.bufferFromPrev} min group buffer` : ""}`;
          const connector =
            s.index === 0 || searchQuery
              ? ""
              : `<div class="drive-connector ${isWalk ? "walk-leg" : ""}" aria-label="${escapeHtml(legAriaLabel)}">
                  <span class="drive-pill">
                    <span class="drive-seg-road">${isWalk ? SVG_ICO_WALK : SVG_ICO_CAR}<span class="drive-mins-num">${s.driveFromPrev}m</span>${miOnlyMatch ? `<span class="drive-dist-muted">· ${escapeHtml(miOnlyMatch[1])}</span>` : ""}</span>${
                      s.bufferFromPrev > 0
                        ? `<span class="drive-seg-group" title="${s.bufferFromPrev} min group get-down &amp; get-in buffer">${SVG_ICO_GROUP}+${s.bufferFromPrev}m</span>`
                        : ""
                    }${
                      s.bufferFromPrev > 0
                        ? `<span class="drive-pill-bar" aria-hidden="true"><span class="drive-bar-road" style="width:${roadPct}%"></span><span class="drive-bar-group" style="width:${bufPct}%"></span></span>`
                        : ""
                    }
                  </span>
                  <span class="drive-dest-tag"><span class="drive-dest-arrow" aria-hidden="true">↓</span> To #${stopNum}</span>
                </div>`;
          const roleBadge =
            s.stop_role === "START"
              ? `<span class="role-badge start">START</span>`
              : s.stop_role === "END"
              ? `<span class="role-badge end">🍽️ END</span>`
              : "";
          const liveSearchBadge =
            isCur && searchQuery
              ? `<span class="role-badge live-now">${liveState.status === "at_home" ? "🎅 AT HOME NOW" : "🛷 ON THE WAY"}</span>`
              : "";
          const distBadge = s.distFromUser !== null ? `<span class="role-badge start">${s.distFromUser.toFixed(1)} mi</span>` : "";

          // Avoid duplicate DOM id when search matches currentStop (Hero already owns #card-{id})
          const cardIdAttr = isCur ? "" : ` id="card-${s.id}"`;

          return `
            <article class="stop-card ${s.stop_role === "END" ? "final-dinner" : ""}"${cardIdAttr}>
              ${connector}
              <div class="card-top">
                <div class="seq-and-time">
                  <span class="seq-badge">#${stopNum}</span>
                  <span class="time-window">${isEndStop(s) ? `Arrive ${s.arrivalFormatted}` : `${s.arrivalFormatted} – ${s.departureFormatted}`}</span>
                  ${isEndStop(s) ? "" : `<span class="visit-dur-pill" title="Planned caroling time at this house">${SVG_ICO_HOUSE}${s.duration}m</span>`}
                  ${liveSearchBadge}
                  ${roleBadge}
                  ${distBadge}
                </div>
                ${
                  isCoordUnlocked && !searchQuery && s.stop_role !== "START" && s.stop_role !== "END"
                    ? `<div class="reorder-controls">
                        <button type="button" class="move-btn" onclick="moveHouseInActiveDay(${s.index}, -1)" aria-label="Move stop up">▲</button>
                        <button type="button" class="move-btn" onclick="moveHouseInActiveDay(${s.index}, 1)" aria-label="Move stop down">▼</button>
                      </div>`
                    : ""
                }
              </div>
              <div class="family-name">${escapeHtml(s.family_name)}</div>
              <div class="address-line" onclick="copyText('${escapeJs(s.address)}', 'Address copied!')">📍 ${escapeHtml(s.address)}</div>
              ${s.notes ? `<div class="notes-line">${escapeHtml(s.notes)}</div>` : ""}
              <div class="card-actions ${isCoordUnlocked ? "coord-actions" : "member-actions"}">
                <a class="nav-btn gmaps" href="${navUrl}" target="_blank" rel="noopener">${isWalk ? "🚶 Walk" : "🧭 Navigate"}</a>
                <button type="button" class="nav-btn headsup" onclick="sendHostHeadsUp('${s.id}')">📲 Heads-Up</button>
                ${
                  isCoordUnlocked
                    ? `<button type="button" class="checkin-btn-muted" onclick="toggleVisited('${s.id}')">✓ Mark Done</button>`
                    : ""
                }
              </div>
            </article>
          `;
        })
        .join("")
    : searchQuery && !fCompleted.length
    ? `<div class="empty-search-msg">No houses match "${escapeHtml(searchQuery)}".</div>`
    : "";

  // Zone C — COMPLETED STOPS (Below Coming Up Next; collapsed accordion by default, auto-expanded on search)
  const completedEl = document.getElementById("completed-section");
  if (fCompleted.length) {
    const isExpanded = searchQuery.length > 0 || completedExpanded;
    const lastDone = fCompleted[fCompleted.length - 1];
    const lastTime = lastDone && lastDone.checked_in_at ? formatClockFromMs(parseIsoMs(lastDone.checked_in_at)) : "";
    const summarySub = lastDone
      ? `Last: ${escapeHtml(lastDone.family_name)}${lastTime ? ` (${escapeHtml(lastTime)})` : ""}`
      : "";

    completedEl.innerHTML = `
      <div class="completed-accordion ${isExpanded ? "open" : ""}">
        <button
          type="button"
          class="completed-accordion-toggle"
          onclick="toggleCompletedAccordion()"
          aria-expanded="${isExpanded ? "true" : "false"}"
        >
          <span class="completed-acc-left">
            <span class="collapsed-check">✅</span>
            <span class="completed-acc-title">Completed Stops (${fCompleted.length})</span>
            ${summarySub ? `<span class="completed-acc-sub">• ${summarySub}</span>` : ""}
          </span>
          <span class="completed-acc-caret" aria-hidden="true">${isExpanded ? "▴" : "▾"}</span>
        </button>
        ${
          isExpanded
            ? `<div class="completed-acc-body">
                ${fCompleted
                  .map((s) => {
                    const checkedTime = s.checked_in_at ? formatClockFromMs(parseIsoMs(s.checked_in_at)) : "";
                    const hasNav = Boolean((s.address && String(s.address).trim()) || (typeof s.lat === "number" && typeof s.lng === "number"));
                    const navUrl = hasNav ? getNavUrl(s.address || "", s.lat, s.lng) : "";
                    return `
                      <div class="stop-card visited-collapsed" id="card-${s.id}">
                        <div class="collapsed-info">
                          <span class="collapsed-check">✓</span>
                          <div class="collapsed-info-text">
                            <div class="collapsed-title-row">
                              <span class="collapsed-title">#${s.index + 1} ${escapeHtml(s.family_name)}</span>
                              ${checkedTime ? `<span class="collapsed-time">${escapeHtml(checkedTime)}</span>` : ""}
                            </div>
                            ${s.address ? `<div class="collapsed-addr" onclick="copyText('${escapeJs(s.address)}', 'Address copied!')">📍 ${escapeHtml(s.address)}</div>` : ""}
                          </div>
                        </div>
                        <div class="collapsed-actions">
                          ${
                            hasNav
                              ? `<a class="collapsed-nav" href="${navUrl}" target="_blank" rel="noopener noreferrer" title="Navigate to ${escapeHtml(s.family_name)}" aria-label="Navigate to ${escapeHtml(s.family_name)}"><svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><polygon points="3 11 22 2 13 21 11 13 3 11"/></svg></a>`
                              : ""
                          }
                          ${isCoordUnlocked ? `<button type="button" class="collapsed-undo" onclick="toggleVisited('${s.id}')">↩ Undo</button>` : ""}
                        </div>
                      </div>
                    `;
                  })
                  .join("")}
              </div>`
            : ""
        }
      </div>
    `;
  } else {
    completedEl.innerHTML = "";
  }

  // Coordinator Footer
  const callBtn = document.getElementById("footer-call-btn");
  const smsBtn = document.getElementById("footer-sms-btn");
  if (settings.coordinator_phone) {
    const digits = settings.coordinator_phone.replace(/[^\d+]/g, "");
    callBtn.href = `tel:${digits}`;
    callBtn.textContent = `📞 Call ${settings.coordinator_name || "Coordinator"}`;
    callBtn.style.display = "inline-block";
    smsBtn.href = `sms:${digits}`;
    smsBtn.textContent = `💬 Text ${settings.coordinator_name || "Coordinator"}`;
    smsBtn.style.display = "inline-block";
  } else {
    callBtn.style.display = "none";
    smsBtn.style.display = "none";
  }

  updateCoordinatorStatusLine();
}

// ---------- Live Actions (Two-State Atomic Coordinator Updates, Shift to Now, Skip, Reset) ----------

function handleCoordinatorAuthFailure() {
  clearCoordinatorSession(activeWardId);
  coordSaveState = {
    status: "auth_expired",
    message: "Coordinator session expired — enter PIN to save.",
    savedAtMs: 0,
    actionLabel: "",
    retryOp: null
  };
  applyUiPrefs();
  render();
  showToast("🔒 Coordinator PIN required — please unlock to save");
}

async function setCarolsLiveAction(action, dayId, houseId, isRetry = false) {
  if (!wardPayload || !dayId || !houseId) return;
  if (!isCoordinatorActive()) {
    handleCoordinatorAuthFailure();
    return;
  }
  if (!isRetry && Date.now() < liveTransitionCooldownUntilMs) {
    return; // Anti-double-tap 700ms guard
  }
  if (!sbClient) {
    const op = { kind: "live_action", action, dayId, houseId, createdAtMs: Date.now() };
    savePendingOp(op);
    coordSaveState = {
      status: "error",
      message: "No internet connection — tap Retry Save once online.",
      savedAtMs: 0,
      actionLabel: action,
      retryOp: op
    };
    render();
    showToast("⚠️ Couldn't save — no internet connection");
    return;
  }

  await enqueueWrite(async () => {
    const dayObj = (wardPayload.carol_days || []).find((d) => d.id === dayId);
    const house = (wardPayload.ward_houses || []).find((h) => h.id === houseId && h.carol_day_id === dayId);
    if (!dayObj || !house) {
      await syncLiveStateSmart({ silent: true, forceFull: true });
      showToast("Schedule updated — please review and tap again");
      return;
    }

    const nowIso = new Date().toISOString();
    const nowMs = Date.now();
    coordSaveState = {
      status: "saving",
      message: "Syncing update to all ward phones…",
      savedAtMs: 0,
      actionLabel: action,
      retryOp: null
    };
    render();

    try {
      let succeeded = false;
      let respPayload = null;
      let usePre008Fallback = serverCapabilities.hasMigration008 === false;

      if (!usePre008Fallback) {
        const { data, error, missingRpc } = await callRpcWithRetry("admin_update_live_status", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_carol_day_id: dayId,
          p_action: action,
          p_house_id: houseId,
          p_actual_timestamp: nowIso
        });
        if (missingRpc) {
          serverCapabilities.hasMigration008 = false;
          usePre008Fallback = true;
        } else if (error) {
          throw error;
        } else if (!data || !data.ok) {
          const errCode = (data && data.error) || "SERVER_ERROR";
          if (errCode === "INVALID_ADMIN_CODE") {
            handleCoordinatorAuthFailure();
            return;
          }
          if (errCode === "HOUSE_NOT_FOUND" || errCode === "HOUSE_ALREADY_VISITED") {
            coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
            await syncLiveStateSmart({ silent: true, forceFull: true });
            showToast("Schedule was just updated — refreshed view");
            return;
          }
          throw new Error(errCode);
        } else {
          serverCapabilities.hasMigration008 = true;
          updateServerClockOffset(data.server_now);
          respPayload = data;
          succeeded = true;
        }
      }

      // Pre-008 Zero-Downtime Dual-Mode Fallback (works immediately before SQL 008 is executed!)
      if (usePre008Fallback) {
        const dayHouses = getDayHouses(dayId);
        if (action === "arrived" || action === "revert_arrived") {
          const nextStatus = action === "arrived" ? "at_home" : "moving";
          const encodedMp = encodeMeetingPointWithLiveMeta(
            wardPayload.ward_settings && wardPayload.ward_settings.meeting_point,
            {
              dayId,
              status: nextStatus,
              stopId: houseId,
              arrivedAtMs: action === "arrived" ? nowMs : 0,
              updatedAtMs: nowMs
            }
          );
          const { data, error } = await callRpcWithRetry("admin_save_ward_settings", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_settings: buildSafeWardSettingsPayload({ meeting_point: encodedMp })
          });
          if (error) throw error;
          if (!data || !data.ok) {
            if (data && data.error === "INVALID_ADMIN_CODE") {
              handleCoordinatorAuthFailure();
              return;
            }
            throw new Error((data && data.error) || "SETTINGS_SAVE_FAILED");
          }
          if (!wardPayload.ward_settings) wardPayload.ward_settings = {};
          wardPayload.ward_settings.meeting_point = encodedMp;
          respPayload = {
            carol_day_id: dayId,
            live_status: nextStatus,
            live_stop_id: houseId,
            live_arrived_at: action === "arrived" ? nowIso : null,
            current_stop_index: house.stop_order || 0,
            last_actual_timestamp: nowIso,
            coordinator_updated_at: nowIso
          };
          succeeded = true;
        } else if (action === "departed") {
          const { data: chkData, error: chkErr } = await callRpcWithRetry("admin_checkin_house", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_house_id: houseId,
            p_visited: true,
            p_actual_timestamp: nowIso
          });
          if (chkErr) throw chkErr;
          if (!chkData || !chkData.ok) {
            if (chkData && chkData.error === "INVALID_ADMIN_CODE") {
              handleCoordinatorAuthFailure();
              return;
            }
            throw new Error((chkData && chkData.error) || "CHECKIN_FAILED");
          }
          // Pre-008 0-row trap guard: carol_day_id is null when UUID didn't match DB!
          if (!chkData.carol_day_id) {
            coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
            await syncLiveStateSmart({ silent: true, forceFull: true });
            showToast("House list changed — refreshed from server, please tap again");
            return;
          }

          const nextStop = dayHouses.find((h) => !h.visited && h.id !== houseId) || null;
          const encodedMp = encodeMeetingPointWithLiveMeta(
            wardPayload.ward_settings && wardPayload.ward_settings.meeting_point,
            {
              dayId,
              status: "moving",
              stopId: nextStop ? nextStop.id : "",
              arrivedAtMs: 0,
              updatedAtMs: nowMs
            }
          );
          // Clear legacy at_home marker in ward_settings so refreshes show Santa moving to next house
          await callRpcWithRetry("admin_save_ward_settings", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_settings: buildSafeWardSettingsPayload({ meeting_point: encodedMp })
          }, { maxAttempts: 2, timeoutMs: 8000 });

          if (!wardPayload.ward_settings) wardPayload.ward_settings = {};
          wardPayload.ward_settings.meeting_point = encodedMp;
          respPayload = {
            carol_day_id: dayId,
            live_status: "moving",
            live_stop_id: nextStop ? nextStop.id : null,
            live_arrived_at: null,
            current_stop_index: typeof chkData.current_stop_index === "number" ? chkData.current_stop_index : 0,
            last_actual_timestamp: nowIso,
            coordinator_updated_at: nowIso
          };
          succeeded = true;
        }
      }

      if (!succeeded || !respPayload) {
        throw new Error("UPDATE_NOT_CONFIRMED");
      }

      // Authoritative Server-Confirmed Commit!
      if (action === "departed") {
        house.visited = true;
        house.checked_in_at = house.checked_in_at || nowIso;
      }
      dayObj.live_status = respPayload.live_status;
      dayObj.live_stop_id = respPayload.live_stop_id || null;
      dayObj.live_arrived_at = respPayload.live_arrived_at || null;
      if (typeof respPayload.current_stop_index === "number") {
        dayObj.current_stop_index = respPayload.current_stop_index;
      }
      dayObj.last_actual_timestamp = respPayload.last_actual_timestamp || nowIso;
      dayObj.coordinator_updated_at = respPayload.coordinator_updated_at || nowIso;

      if (serverCapabilities.hasMigration008 === true && wardPayload.ward_settings && wardPayload.ward_settings.meeting_point) {
        wardPayload.ward_settings.meeting_point = parseMeetingPointWithLiveMeta(wardPayload.ward_settings.meeting_point).cleanText;
      }

      clearPendingOp(activeWardId);
      localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
      lastSuccessfulSyncMs = Date.now();
      liveTransitionCooldownUntilMs = Date.now() + 700;
      coordSaveState = {
        status: "saved",
        message: "Saved & sent to all phones",
        savedAtMs: Date.now(),
        actionLabel: action,
        retryOp: null
      };

      broadcastPiiFreeEtaShift(dayId, dayObj.current_stop_index, dayObj.last_actual_timestamp, {
        live_status: dayObj.live_status,
        live_stop_id: dayObj.live_stop_id,
        live_arrived_at: dayObj.live_arrived_at,
        coordinator_updated_at: dayObj.coordinator_updated_at,
        visited_house_id: action === "departed" ? houseId : undefined
      });

      render();
      showToast(
        action === "arrived"
          ? `🎅 Santa is dancing at ${house.family_name}! Updated for all phones.`
          : action === "revert_arrived"
          ? `↩ Switched back to moving toward ${house.family_name}`
          : `🛷 Moving to next house! Updated for all phones.`
      );

      // Offer 1-tap popup-safe Heads-Up WhatsApp prompt for the next unvisited house
      if (action === "departed" && !isRetry && dayObj.live_stop_id) {
        const nextSched = calculateSchedule(dayObj, getDayHouses(dayId), { live: true });
        const nextStop = nextSched.computed.find((s) => s.id === dayObj.live_stop_id && !s.visited);
        if (nextStop) {
          openPostDepartHeadsUpPrompt(nextStop);
        }
      }
    } catch (err) {
      const errMsg = String((err && (err.message || err.code)) || "");
      if (errMsg === "INVALID_ADMIN_CODE") {
        handleCoordinatorAuthFailure();
        return;
      }
      const op = { kind: "live_action", action, dayId, houseId, createdAtMs: Date.now() };
      savePendingOp(op);
      coordSaveState = {
        status: "error",
        message:
          errMsg === "RATE_LIMITED"
            ? "Server busy right now — wait a moment and tap Retry Save."
            : "Not saved — Weak signal or server busy.",
        savedAtMs: 0,
        actionLabel: action,
        retryOp: op
      };
      render();
      showToast("⚠️ Couldn't save — tap Retry Save");
    }
  });
}

let postDepartHeadsUpHouseId = null;

function openPostDepartHeadsUpPrompt(nextStop) {
  const modal = document.getElementById("post-depart-headsup-modal");
  if (!modal || !nextStop) return;
  postDepartHeadsUpHouseId = nextStop.id;
  const titleEl = document.getElementById("post-depart-headsup-title");
  const bodyEl = document.getElementById("post-depart-headsup-body");
  const mapCb = document.getElementById("post-depart-include-map");
  const addrCb = document.getElementById("post-depart-include-address");
  if (titleEl) {
    titleEl.textContent = `🛷 Moving to #${nextStop.index + 1} ${nextStop.family_name}`;
  }
  if (bodyEl) {
    bodyEl.textContent = `Would you like to send a WhatsApp Heads-Up message to ${nextStop.family_name} (ETA ${nextStop.arrivalFormatted})?`;
  }
  if (mapCb) {
    mapCb.checked = prefs.includeHeadsUpMapLink !== false;
  }
  if (addrCb) {
    addrCb.checked = prefs.includeHeadsUpAddress === true;
  }
  modal.classList.add("open");
}

function confirmPostDepartHeadsUp() {
  const targetId = postDepartHeadsUpHouseId;
  postDepartHeadsUpHouseId = null;
  const mapCb = document.getElementById("post-depart-include-map");
  const addrCb = document.getElementById("post-depart-include-address");
  const includeMap = mapCb ? mapCb.checked : prefs.includeHeadsUpMapLink !== false;
  const includeAddress = addrCb ? addrCb.checked : prefs.includeHeadsUpAddress === true;
  prefs.includeHeadsUpMapLink = includeMap;
  prefs.includeHeadsUpAddress = includeAddress;
  savePrefs();
  closeModal("post-depart-headsup-modal");
  if (targetId) {
    sendHostHeadsUp(targetId, null, includeMap, includeAddress);
  }
}

async function retryPendingCoordinatorOp() {
  const op = coordSaveState.retryOp || loadPendingOp(activeWardId);
  if (!op) return;
  if (op.kind === "live_action") {
    await setCarolsLiveAction(op.action, op.dayId, op.houseId, true);
  } else if (op.kind === "toggle_visited") {
    await toggleVisited(op.houseId, op.targetVisited);
  }
}

async function toggleVisited(houseId, forcedVisited = null) {
  if (!wardPayload) return;
  if (!isCoordinatorActive()) {
    showToast("🔒 Only Ward Coordinators can mark houses done or undo.");
    return;
  }
  const house = wardPayload.ward_houses.find((h) => h.id === houseId);
  if (!house) return;
  const nextVisited = typeof forcedVisited === "boolean" ? forcedVisited : !house.visited;
  const nowIso = new Date().toISOString();
  const nowMs = Date.now();

  if (!sbClient) {
    const op = { kind: "toggle_visited", houseId, targetVisited: nextVisited, createdAtMs: nowMs };
    savePendingOp(op);
    coordSaveState = {
      status: "error",
      message: "No internet connection — tap Retry Save once online.",
      savedAtMs: 0,
      actionLabel: "toggle_visited",
      retryOp: op
    };
    render();
    showToast("⚠️ Couldn't save — no internet connection");
    return;
  }

  await enqueueWrite(async () => {
    coordSaveState = { status: "saving", message: "Saving to server…", savedAtMs: 0, actionLabel: "toggle_visited", retryOp: null };
    render();
    try {
      const { data, error } = await callRpcWithRetry("admin_checkin_house", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_house_id: houseId,
        p_visited: nextVisited,
        p_actual_timestamp: nowIso
      });
      if (error) throw error;
      if (!data || !data.ok) {
        if (data && data.error === "INVALID_ADMIN_CODE") {
          handleCoordinatorAuthFailure();
          return;
        }
        if (data && data.error === "HOUSE_NOT_FOUND") {
          coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
          await syncLiveStateSmart({ silent: true, forceFull: true });
          showToast("Schedule changed — refreshed from server");
          return;
        }
        throw new Error((data && data.error) || "CHECKIN_FAILED");
      }
      if (!data.carol_day_id) {
        coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
        await syncLiveStateSmart({ silent: true, forceFull: true });
        showToast("Schedule changed — refreshed from server, please tap again");
        return;
      }

      house.visited = nextVisited;
      house.checked_in_at = nextVisited ? nowIso : null;
      const dayObj = (wardPayload.carol_days || []).find((d) => d.id === data.carol_day_id);
      const dayHouses = getDayHouses(data.carol_day_id);
      const nextStop = dayHouses.find((h) => !h.visited) || null;
      const coordTs = data.coordinator_updated_at || nowIso;
      if (dayObj) {
        dayObj.current_stop_index = typeof data.current_stop_index === "number" ? data.current_stop_index : 0;
        dayObj.live_status = "moving";
        dayObj.live_stop_id = data.live_stop_id !== undefined ? data.live_stop_id : (nextStop ? nextStop.id : null);
        dayObj.live_arrived_at = null;
        dayObj.last_actual_timestamp = nowIso;
        dayObj.coordinator_updated_at = coordTs;
      }
      if (serverCapabilities.hasMigration008 === false && wardPayload.ward_settings) {
        const encodedMp = encodeMeetingPointWithLiveMeta(wardPayload.ward_settings.meeting_point, {
          dayId: data.carol_day_id,
          status: "moving",
          stopId: nextStop ? nextStop.id : "",
          arrivedAtMs: 0,
          updatedAtMs: nowMs
        });
        wardPayload.ward_settings.meeting_point = encodedMp;
        await callRpcWithRetry("admin_save_ward_settings", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_settings: buildSafeWardSettingsPayload({ meeting_point: encodedMp })
        }, { maxAttempts: 2, timeoutMs: 8000 });
      }

      clearPendingOp(activeWardId);
      localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
      lastSuccessfulSyncMs = Date.now();
      coordSaveState = { status: "saved", message: "Saved & sent to all phones", savedAtMs: Date.now(), actionLabel: "toggle_visited", retryOp: null };

      broadcastPiiFreeEtaShift(data.carol_day_id, data.current_stop_index, nowIso, {
        live_status: "moving",
        live_stop_id: nextStop ? nextStop.id : null,
        live_arrived_at: null,
        coordinator_updated_at: coordTs,
        visited_house_id: nextVisited ? houseId : undefined,
        unvisited_house_id: !nextVisited ? houseId : undefined
      });
      render();
      showToast(nextVisited ? `✓ Marked done: ${house.family_name}` : `↩ Undid: ${house.family_name}`);
    } catch (err) {
      const op = { kind: "toggle_visited", houseId, targetVisited: nextVisited, createdAtMs: nowMs };
      savePendingOp(op);
      coordSaveState = {
        status: "error",
        message: "Not saved — Weak signal or server busy.",
        savedAtMs: 0,
        actionLabel: "toggle_visited",
        retryOp: op
      };
      render();
      showToast("⚠️ Couldn't save — tap Retry Save");
    }
  });
}

async function shiftScheduleToNow() {
  if (!isCoordinatorActive()) {
    showToast("🔒 Unlock Coordinator Mode to adjust live schedule times");
    return;
  }
  const days = getDays();
  const activeDay = days.find((d) => d.id === activeDayId);
  if (!activeDay) return;
  const houses = getDayHouses(activeDay.id);
  const nextIdx = houses.findIndex((h) => !h.visited);
  if (nextIdx === -1) return showToast("All stops completed!");

  showToast("⏱️ Calculating remaining drive times for current traffic...");

  // Clone before mutating so an RPC failure never leaves wardPayload half-mutated
  const clonedHouses = houses.map((h) => ({ ...h }));
  const refreshStartIdx = Math.max(0, nextIdx - 1);
  const remainingSlice = clonedHouses.slice(refreshStartIdx);
  const { profile } = await window.CarolOptimizer.refreshRouteLegsWithTraffic(remainingSlice, "now");

  const now = new Date();
  const nowMins = now.getHours() * 60 + now.getMinutes();
  const bufferMins = getDayBufferMins(activeDay);
  const liveState = resolveDayLiveState(activeDay, clonedHouses, wardPayload && wardPayload.ward_settings);
  const liveCheck = calculateSchedule(activeDay, clonedHouses, { live: true });
  const staticSched = calculateSchedule(activeDay, clonedHouses, {
    live: false,
    capMult: Math.max(1.08, profile.mult)
  });
  const baseStart = timeStrToMinutes(activeDay.start_time);
  const offsetFromStart =
    liveState.status === "moving" && nextIdx > 0
      ? staticSched.computed[nextIdx - 1].departureMins - baseStart
      : staticSched.computed[nextIdx].arrivalMins - baseStart;

  const adjusted = (((nowMins - offsetFromStart) % 1440) + 1440) % 1440;
  // Once caroling has started at Stop #1 (live-anchored), NEVER overwrite scheduled start_time so behind/ahead pace stays true!
  const newStartTime = liveCheck.isLiveAnchored
    ? activeDay.start_time
    : `${String(Math.floor(adjusted / 60)).padStart(2, "0")}:${String(adjusted % 60).padStart(2, "0")}`;

  await enqueueWrite(async () => {
    coordSaveState = { status: "saving", message: "Syncing adjusted schedule…", savedAtMs: 0, actionLabel: "shift", retryOp: null };
    render();
    try {
      const { data: dRes, error: dErr } = await callRpcWithRetry("admin_upsert_carol_day", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_season_id: activeDay.season_id,
        p_day_id: activeDay.id,
        p_day_number: activeDay.day_number,
        p_label: activeDay.label,
        p_carol_date: activeDay.carol_date || null,
        p_start_time: newStartTime,
        p_avg_visit_mins: activeDay.avg_visit_mins || 20,
        p_drive_buffer_mins: bufferMins
      });
      if (dErr) throw dErr;
      if (!dRes || !dRes.ok) {
        if (dRes && dRes.error === "INVALID_ADMIN_CODE") {
          handleCoordinatorAuthFailure();
          return;
        }
        throw new Error((dRes && dRes.error) || "DAY_UPDATE_FAILED");
      }

      const { data: oRes, error: oErr } = await callRpcWithRetry("admin_save_house_order", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_carol_day_id: activeDay.id,
        p_ordered_houses: clonedHouses
      });
      if (oErr) throw oErr;
      if (!oRes || !oRes.ok) {
        throw new Error((oRes && oRes.error) || "ORDER_UPDATE_FAILED");
      }

      // Commit calibrated leg estimates & new start_time ONLY after both RPCs succeed
      const clonedById = new Map(clonedHouses.map((ch) => [ch.id, ch]));
      ((wardPayload && wardPayload.ward_houses) || []).forEach((wh) => {
        const updated = clonedById.get(wh.id);
        if (updated) {
          wh.drive_mins = updated.drive_mins;
          wh.distance_label = updated.distance_label;
        }
      });

      const nowIso = now.toISOString();
      activeDay.start_time = newStartTime;
      activeDay.coordinator_updated_at = (oRes && oRes.server_now) || nowIso;
      localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
      coordSaveState = { status: "saved", message: "Adjusted times synced", savedAtMs: Date.now(), actionLabel: "shift", retryOp: null };
      broadcastPiiFreeEtaShift(activeDay.id, nextIdx, nowIso, {
        coordinator_updated_at: activeDay.coordinator_updated_at,
        structure_changed: true
      });
      render();
      showToast(`⏱️ Synced live schedule to ${minutesToTimeStr(nowMins)} (${profile.label})`);
    } catch (err) {
      coordSaveState = {
        status: "error",
        message: "Could not save adjusted times — check signal and try again.",
        savedAtMs: 0,
        actionLabel: "shift",
        retryOp: null
      };
      render();
      showToast("⚠️ Could not sync adjusted times — check internet");
    }
  });
}

async function skipHouseForLater(houseId) {
  if (!isCoordinatorActive() || !sbClient) return;
  const houses = getDayHouses(activeDayId);
  const idx = houses.findIndex((h) => h.id === houseId);
  if (idx === -1) return;
  const h = houses[idx];
  if (!window.confirm(`Skip "${h.family_name}" for now and move before the Final Stop to revisit later?`)) return;

  const reordered = houses.map((item) => ({ ...item }));
  const [moved] = reordered.splice(idx, 1);
  moved.notes = moved.notes && !moved.notes.includes("Revisit")
    ? `⏭️ Revisit Later • ${moved.notes}`
    : (moved.notes || "⏭️ Revisit Later (Not home earlier)");
  const endIdx = reordered.findIndex((x) => x.stop_role === "END");
  const insertPos = endIdx !== -1 ? endIdx : reordered.length;
  reordered.splice(insertPos, 0, moved);

  const updated = window.CarolOptimizer.recomputeLegEstimates(reordered, "afternoon");
  await window.CarolOptimizer.refreshRouteLegsWithTraffic(updated, "afternoon");

  // Red Team D4 Fix: NEVER use admin_bulk_save_houses(p_replace_day: true)!
  // Update notes via admin_upsert_single_house + reorder via admin_save_house_order (100% preserves UUIDs & visited flags!)
  await enqueueWrite(async () => {
    coordSaveState = { status: "saving", message: "Moving stop to revisit later…", savedAtMs: 0, actionLabel: "skip", retryOp: null };
    render();
    try {
      const { data: noteRes, error: noteErr } = await callRpcWithRetry("admin_upsert_single_house", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_house: moved
      });
      if (noteErr) throw noteErr;
      if (!noteRes || !noteRes.ok) {
        if (noteRes && noteRes.error === "INVALID_ADMIN_CODE") {
          handleCoordinatorAuthFailure();
          return;
        }
        throw new Error((noteRes && noteRes.error) || "SKIP_NOTE_FAILED");
      }

      const { data: ordRes, error: ordErr } = await callRpcWithRetry("admin_save_house_order", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_carol_day_id: activeDayId,
        p_ordered_houses: updated
      });
      if (ordErr) throw ordErr;
      if (!ordRes || !ordRes.ok) {
        throw new Error((ordRes && ordRes.error) || "SKIP_ORDER_FAILED");
      }

      const nextUnvisited = updated.find((x) => !x.visited) || null;
      const nowIso = new Date().toISOString();
      if (serverCapabilities.hasMigration008 === true) {
        await callRpcWithRetry("admin_update_live_status", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_carol_day_id: activeDayId,
          p_action: "reset_moving",
          p_house_id: nextUnvisited ? nextUnvisited.id : null,
          p_actual_timestamp: nowIso
        });
      }

      coordSaveState = { status: "saved", message: "Moved stop to revisit later", savedAtMs: Date.now(), actionLabel: "skip", retryOp: null };
      await syncLiveStateSmart({ silent: true, forceFull: true });
      broadcastPiiFreeEtaShift(activeDayId, idx, nowIso, {
        live_status: "moving",
        live_stop_id: nextUnvisited ? nextUnvisited.id : null,
        structure_changed: true
      });
      showToast(`⏭️ Moved ${moved.family_name} to #${insertPos + 1} (Revisit Later)`);
    } catch (err) {
      coordSaveState = { status: "error", message: "Could not move stop — check signal and try again.", savedAtMs: 0, actionLabel: "skip", retryOp: null };
      render();
      showToast("⚠️ Could not skip house — please try again");
    }
  });
}

async function resetDayCheckIns() {
  const dayId = document.getElementById("opt-day-select")?.value || activeDayId;
  if (!dayId || !isCoordinatorActive() || !sbClient) return;
  if (!window.confirm("Reset all check-ins on this carol day back to 0 visited?")) return;

  const houses = getDayHouses(dayId);
  if (!houses.length || !wardPayload?.active_season) return;
  const cleared = houses.map((h) => ({ ...h, visited: false, checked_in_at: null }));
  await enqueueWrite(async () => {
    const { data, error } = await callRpcWithRetry("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: dayId,
      p_houses: cleared,
      p_replace_day: true
    });
    if (!error && data && data.ok) {
      const nowIso = new Date().toISOString();
      if (serverCapabilities.hasMigration008 === false && wardPayload.ward_settings) {
        const cleanMp = parseMeetingPointWithLiveMeta(wardPayload.ward_settings.meeting_point).cleanText;
        await callRpcWithRetry("admin_save_ward_settings", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_settings: buildSafeWardSettingsPayload({ meeting_point: cleanMp })
        }, { maxAttempts: 2, timeoutMs: 8000 });
      }
      await syncLiveStateSmart({ silent: true, forceFull: true });
      broadcastPiiFreeEtaShift(dayId, 0, nowIso, { live_status: "moving", structure_changed: true });
      populateAdminControls();
      showToast("🔄 All check-ins reset to 0!");
    } else {
      showToast(`Reset failed: ${(data && data.error) || (error && error.message) || "Error"}`);
    }
  });
}

function copyFullDaySchedule() {
  const activeDay = getDays().find((d) => d.id === activeDayId);
  if (!activeDay) return;
  const { computed, totalTravelMins, totalBufferMins, bufferMins, totalMiles } = calculateSchedule(activeDay, getDayHouses(activeDay.id));
  if (!computed.length) return showToast("No stops to copy");

  const w = CFG.WARDS[activeWardId];
  let txt = `🎄 *St. Mary's Christmas Carol — ${w.full}*\n📅 ${activeDay.label} (${computed.length} houses • ${totalMiles.toFixed(1)} mi • ~${totalTravelMins + totalBufferMins}m travel${bufferMins > 0 ? ` incl. ${bufferMins}m buffer` : ""})\n\n`;
  computed.forEach((s) => {
    const timeLabel = isEndStop(s) ? `Arrive ${s.arrivalFormatted}` : `${s.arrivalFormatted} – ${s.departureFormatted}`;
    txt += `${s.index + 1}. *${s.family_name}* (${timeLabel})${s.stop_role === "END" ? " 🍽️" : ""}\n   📍 ${s.address}\n`;
  });
  copyText(txt, "📋 Full day schedule copied to clipboard!");
}

function openPrintOptionsModal() {
  const activeDay = getDays().find((d) => d.id === activeDayId);
  if (!activeDay) return showToast("No carol day selected");
  if (!getDayHouses(activeDay.id).length) return showToast("No houses scheduled for this day");
  document.getElementById("print-options-modal").classList.add("open");
}

function buildPrintHeaderHtml(w, activeDay, seasonName, gatherStr, finalStop, count, defaultVisitMins, totalTravelMins, totalMiles, subtitlePrefix, coordLine, bufferMins = 0) {
  return `
    <div class="pb-header">
      <div class="pb-brand">
        <svg width="28" height="28" viewBox="0 0 24 24" fill="none" aria-hidden="true">
          <path d="M12 1.2L13.3 5.2L17.2 6.2L13.3 7.2L12 11.2L10.7 7.2L6.8 6.2L10.7 5.2L12 1.2Z" fill="#F5C542" />
          <polygon points="12,8.5 7,15.5 17,15.5" fill="#10B981" />
          <polygon points="12,12.5 5,20.5 19,20.5" fill="#059669" />
          <rect x="11" y="20.5" width="2" height="2.3" rx="0.6" fill="#D9A441" />
        </svg>
        <div>
          <div class="pb-title">${escapeHtml(w.full)} • ${escapeHtml(activeDay.label)}</div>
          <div class="pb-sub">${subtitlePrefix ? `${subtitlePrefix} • ` : ""}${escapeHtml(CFG.churchName)} • ${escapeHtml(seasonName)}</div>
        </div>
      </div>
      <div class="pb-meta">
        <div>Gather: <strong>${gatherStr}</strong> • Final ETA: <strong>${finalStop ? finalStop.arrivalFormatted : "--"}</strong></div>
        <div><strong>${count} stops</strong> • <strong>${defaultVisitMins}m/house</strong>${bufferMins > 0 ? ` • <strong>+${bufferMins}m buffer</strong>` : ""} • <strong>${formatDriveDuration(totalTravelMins)} (${totalMiles.toFixed(1)} mi)</strong></div>
        ${coordLine || ""}
      </div>
    </div>
  `;
}

function printDayBackup(mode = "schedule") {
  closeModal("print-options-modal");
  const activeDay = getDays().find((d) => d.id === activeDayId);
  if (!activeDay) return showToast("No carol day selected");
  const houses = getDayHouses(activeDay.id);
  const { computed, totalTravelMins, totalBufferMins, bufferMins, totalMiles } = calculateSchedule(activeDay, houses, { live: false });
  const totalTransitionMins = totalTravelMins + totalBufferMins;
  if (!computed.length) return showToast("No houses scheduled for this day");

  const sheet = document.getElementById("print-backup-sheet");
  if (!sheet) return window.print();
  sheet.classList.remove("sb-print-mode", "sb-size-12", "sb-size-large");
  document.documentElement.classList.remove("printing-songbook");

  const w = CFG.WARDS[activeWardId];
  const seasonName = (wardPayload && wardPayload.active_season && wardPayload.active_season.name) || "Christmas Carol";
  const settings = (wardPayload && wardPayload.ward_settings) || {};
  const defaultVisitMins = Number(activeDay.avg_visit_mins) || Number(settings.default_visit_mins) || 20;
  const gatherStr = minutesToTimeStr(timeStrToMinutes(activeDay.start_time));
  const coordLine =
    settings.coordinator_name || settings.coordinator_phone
      ? `<div>Coordinator: <strong>${escapeHtml(settings.coordinator_name || "Ward Coordinator")}</strong>${settings.coordinator_phone ? ` • ${escapeHtml(settings.coordinator_phone)}` : ""}</div>`
      : "";
  const finalStop = computed[computed.length - 1];
  const currentIdx = computed.findIndex((s) => !s.visited);
  const printedAt = new Date().toLocaleString([], {
    month: "short",
    day: "numeric",
    year: "numeric",
    hour: "numeric",
    minute: "2-digit"
  });

  const rowsHtml = computed
    .map((s) => {
      const roleTag =
        s.stop_role === "START"
          ? `<span class="pb-role start">START</span>`
          : s.stop_role === "END"
          ? `<span class="pb-role end">🍽️ END</span>`
          : "";
      const noteParts = [];
      if (s.phone) noteParts.push(`📞 ${s.phone}`);
      if (s.notes) noteParts.push(s.notes);
      const noteHtml = noteParts.length ? `<div class="pb-note">${escapeHtml(noteParts.join(" • "))}</div>` : "";
      const miMatch = String(s.distance_label || "").match(/(\d+(?:\.\d+)?\s*mi\b)/i);
      const legText =
        s.index === 0
          ? "Start"
          : s.isWalk
          ? `🚶 ${s.driveFromPrev}m walk`
          : `${s.driveFromPrev}m${s.bufferFromPrev > 0 ? `+${s.bufferFromPrev}m` : ""}${miMatch ? " • " + miMatch[1] : ""}`;
      return `
        <tr>
          <td class="pb-num">#${s.index + 1}</td>
          <td class="pb-time">${isEndStop(s) ? `Arrive ${s.arrivalFormatted}` : `${s.arrivalFormatted} – ${s.departureFormatted}<div class="pb-note">${s.duration}m visit</div>`}</td>
          <td>
            <div class="pb-fam">${escapeHtml(s.family_name)}${roleTag}</div>
            ${noteHtml}
          </td>
          <td class="pb-addr">${escapeHtml(s.address)}</td>
          <td class="pb-leg">${escapeHtml(legText)}</td>
          <td class="pb-chk">${s.visited ? "☑" : "☐"}</td>
        </tr>
      `;
    })
    .join("");

  const schedulePageHtml = `
    <div>
      ${buildPrintHeaderHtml(w, activeDay, seasonName, gatherStr, finalStop, computed.length, defaultVisitMins, totalTransitionMins, totalMiles, "📋 Schedule", coordLine, bufferMins)}
      <table class="pb-table">
        <thead>
          <tr>
            <th>#</th>
            <th>ETA Window</th>
            <th>Family &amp; Notes</th>
            <th>Address</th>
            <th>Drive</th>
            <th style="text-align:center;">✓</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
      <div class="pb-footer">
        <span>Printed ${escapeHtml(printedAt)}</span>
        <span>${mode === "both" ? "Page 1 of 2 • Schedule" : "St. Mary's Christmas Carol Backup Sheet • Live ETAs sync in app"}</span>
      </div>
    </div>
  `;

  const mapHeight = mode === "both" ? 560 : 455;
  const mapSvgHtml = renderOfflineRouteSvg(computed, currentIdx, { width: 740, height: mapHeight });
  const stopKeyHtml =
    mode === "map"
      ? `<div class="pb-stop-key">${computed
          .map((s) => {
            const miMatch = String(s.distance_label || "").match(/(\d+(?:\.\d+)?\s*mi\b)/i);
            const leg = s.index === 0 ? "Start" : miMatch ? miMatch[1] : `${s.driveFromPrev}m`;
            return `
              <div class="pb-stop-key-item">
                <span><strong class="pb-num">#${s.index + 1}</strong> <span class="pb-fam">${escapeHtml(s.family_name)}</span></span>
                <span class="pb-note">${s.arrivalFormatted} • ${escapeHtml(leg)}</span>
              </div>
            `;
          })
          .join("")}</div>`
      : "";

  const mapPageHtml = `
    <div class="${mode === "both" ? "pb-page-break" : ""}">
      ${buildPrintHeaderHtml(w, activeDay, seasonName, gatherStr, finalStop, computed.length, defaultVisitMins, totalTransitionMins, totalMiles, "🗺️ Route Map", "", bufferMins)}
      <div class="pb-map-frame">
        ${mapSvgHtml}
        <div class="pb-map-legend">
          <span>🟢 Done</span>
          <span>🟡 Next Stop</span>
          <span>🔴 Final Stop</span>
          <span>🟠 ≥ 3.0 mi leg</span>
          <span>◌ Other Carol Days</span>
        </div>
      </div>
      ${stopKeyHtml}
      <div class="pb-footer">
        <span>Printed ${escapeHtml(printedAt)}</span>
        <span>${mode === "both" ? "Page 2 of 2 • Route Map (Names & Leg Distances)" : "St. Mary's Christmas Carol Route Map • Names & Leg Distances Included"}</span>
      </div>
    </div>
  `;

  if (mode === "both") {
    sheet.innerHTML = schedulePageHtml + mapPageHtml;
  } else if (mode === "map") {
    sheet.innerHTML = mapPageHtml;
  } else {
    sheet.innerHTML = schedulePageHtml;
  }

  setTimeout(() => window.print(), 60);
}

function printRouteMapBackup() {
  printDayBackup("map");
}

function openQuickHelpModal() {
  const isAdmin = isCoordinatorActive();
  const titleEl = document.getElementById("quick-help-title");
  const bodyEl = document.getElementById("quick-help-body");
  if (!titleEl || !bodyEl) return;

  if (isAdmin) {
    titleEl.textContent = `🔐 Coordinator Guide (${CFG.WARDS[activeWardId].short})`;
    bodyEl.innerHTML = `
      <div><strong style="color: var(--accent-gold);">1. Persistent Coordinator Mode (🔓):</strong> Tap <strong>🔓</strong> to lock/unlock Coordinator Mode anytime (stays unlocked across page refreshes for 8 hours). Tap <strong>⚙️</strong> for <strong>🗺️ Route &amp; Stops</strong>, <strong>📅 Schedule &amp; Ward</strong>, <strong>📣 Share &amp; Security</strong>, and <strong>📱 My Device</strong>.</div>
      <div><strong style="color: var(--accent-mint);">2. Simple 2-Step Live Updates:</strong><br/>• Tap <strong>🎅 Arrived at Home</strong> when Santa arrives → shows <em>"Santa is dancing at this home!"</em> to all ward phones.<br/>• Tap <strong>🛷 Moving to Next House</strong> when leaving → marks the home visited and shows <em>"Santa is moving to next house!"</em>.<br/>• Wait for <strong>✅ Saved &amp; sent to all phones</strong>; if cellular signal drops, tap <strong>↻ Retry Save</strong>.</div>
      <div><strong style="color: var(--accent-sky);">3. Adjusting Times, Skips &amp; Route Map:</strong> Tap <strong>⏱️ Adjust Times</strong> to shift remaining ETAs to now, or <strong>⏭️ Skip / Later</strong> if a family is away. Expand <strong>🗺️ Route Map</strong> to add houses (<strong>＋🏠</strong>), reassign stops, or print Schedule + Map.</div>
      <div><strong style="color: var(--accent-purple);">4. Songbook Studio (🎵):</strong> Swipe up while reading lyrics for full-screen mobile view; swipe back down or tap the top pill for controls. Approve <strong>🔔 Pending Songs</strong>, organize Color Groups, attach karaoke audio, or print booklets.</div>
      <div><strong style="color: var(--accent-crimson-soft);">5. Broadcasts &amp; Invites:</strong> Use <strong>📢 Broadcast</strong> for live announcements with auto-clear timers, or share <strong>📲 Family / Coordinator WhatsApp Invites</strong> in <strong>⚙️ → 📣 Share &amp; Security</strong>.</div>
    `;
  } else {
    titleEl.textContent = "❓ How to Use St. Mary's Carol App";
    bodyEl.innerHTML = `
      <div><strong style="color: var(--accent-gold);">1. Follow Santa Live:</strong> The top card shows where Santa is right now — either <strong>🛷 Santa is moving to next house!</strong> or <strong>🎅 Santa is dancing at this home!</strong> Check the top line to see when your Coordinator last updated, and tap <strong>↻ Refresh</strong> anytime for the latest status.</div>
      <div><strong style="color: var(--accent-sky);">2. Find Your Home &amp; Navigate:</strong> Scroll <strong>Coming Up Next</strong> or type your family name/street in <strong>🔍 Search</strong> to check your home's arrival time. Tap <strong>🧭 Navigate</strong> to open Maps (switch Google / Apple / Waze in <strong>⚙️ Settings</strong>).</div>
      <div><strong style="color: var(--accent-mint);">3. Live Route Map &amp; Print Backup:</strong> Expand <strong>🗺️ Route Map</strong> to see Santa's live route, switch carol days, pinch-to-zoom, or tap <strong>🖨️</strong> to print or save a PDF backup.</div>
      <div><strong style="color: var(--accent-purple);">4. Full-Screen Songbook &amp; Karaoke (🎵):</strong> Tap <strong>🎵</strong> in the header for Malayalam &amp; English carol lyrics. While reading on mobile, <strong>scroll down</strong> to enjoy full-screen lyrics, and <strong>scroll back up</strong> (or tap the top pill) to bring back controls, <code>A-/A+</code> sizing, 🔍 search, and karaoke audio.</div>
      <div><strong style="color: var(--text-primary);">5. Comfortable Reading &amp; Offline App:</strong> Switch <strong>🌙 / ☀️</strong> Night/Snow themes or <strong>Aa+</strong> Large Print, and tap <strong>Install App</strong> at the bottom so everything stays ready even with weak outdoor signal.</div>
    `;
  }
  document.getElementById("quick-help-modal").classList.add("open");
}

function openSongbookHelpModal() {
  const isAdmin = isCoordinatorActive();
  const titleEl = document.getElementById("quick-help-title");
  const bodyEl = document.getElementById("quick-help-body");
  if (!titleEl || !bodyEl) return;

  titleEl.textContent = "🎵 Carol Songbook Help";
  bodyEl.innerHTML = `
    <div><strong style="color: var(--accent-sky);">1. Full-Screen Mobile Read Mode:</strong> Scroll down through a song's lyrics and the controls automatically tuck away so lyrics fill your entire phone screen! <strong>Scroll back up</strong>, tap the lyrics, or tap the top <strong>▾ Controls</strong> pill anytime to bring controls back.</div>
    <div><strong style="color: var(--accent-gold);">2. Quick Search &amp; Color Filter (🔍):</strong> Tap <strong>🔍</strong> in the toolbar to open the floating song pills menu. Type a <strong>song #</strong> (e.g. <code>5</code>), <strong>title</strong>, or any word from <strong>Malayalam / English lyrics</strong> — or tap a <strong>color chip</strong> to view just that group.</div>
    <div><strong style="color: var(--accent-mint);">3. Text Size, Karaoke Audio &amp; Print (A-/A+, 🖨️):</strong> Tap <strong>A- / A+</strong> to resize lyrics. Songs with <strong>🎵</strong> keep an audio-only Karaoke bar docked at the bottom even in full-screen reading. Tap <strong>🖨️</strong> for <strong>All / This Song / Pick &amp; Choose</strong> printing.</div>
    <div><strong style="color: var(--accent-purple);">4. Add / Edit &amp; അ→Aa Manglish (+ Add / ✏️ Edit):</strong> Change a title, assign a <strong>🎨 Color Group</strong>, tap <strong>✨ Clean</strong>, or tap <strong>അ→Aa Manglish</strong> to convert Malayalam lyrics to Manglish offline.</div>
    ${
      isAdmin
        ? `<div><strong style="color: var(--accent-crimson-soft);">5. Coordinator Approvals &amp; Sync (🔓):</strong> Unlocked Coordinators publish edits immediately to all ward phones, can delete songs, and can review member submissions in <strong>🔔 Pending Song Approvals</strong> at the top of the Songbook.</div>`
        : `<div><strong style="color: var(--text-primary);">5. Member Submissions:</strong> Any song you add or edit stays ready on your phone right away and is sent to your Ward Coordinator for quick approval so everyone in the ward gets it.</div>`
    }
  `;
  document.getElementById("quick-help-modal").classList.add("open");
}

function shareWhatsAppStatus() {
  const days = getDays();
  const activeDay = days.find((d) => d.id === activeDayId);
  if (!activeDay) return;
  const { computed, isLiveAnchored, scheduleDeltaMins } = calculateSchedule(activeDay, getDayHouses(activeDay.id));
  const liveState = resolveDayLiveState(activeDay, computed, wardPayload && wardPayload.ward_settings);
  const done = computed.filter((s) => s.visited);
  const current = (liveState.stopId ? computed.find((s) => s.id === liveState.stopId && !s.visited) : null) || computed.find((s) => !s.visited);
  const finalStop = computed[computed.length - 1];
  const w = CFG.WARDS[activeWardId];
  const dayShort = `Day ${activeDay.day_number || 1}`;
  const savedPin = (localStorage.getItem(keyUserCode(activeWardId)) || "").trim();
  const link = `${CFG.publicBaseUrl}?ward=${activeWardId}`;
  const paceTag =
    isLiveAnchored && Math.abs(scheduleDeltaMins) >= 3
      ? ` (${scheduleDeltaMins > 0 ? `${scheduleDeltaMins}m behind` : `${Math.abs(scheduleDeltaMins)}m ahead`})`
      : "";

  let msg = `🎄🎅 *Carol ${dayShort} — Live Update*${paceTag}\n*${w.full}*\n`;
  if (done.length > 0) {
    const lastDone = done[done.length - 1];
    msg += `✅ *Completed:* #${lastDone.index + 1} ${lastDone.family_name} (${done.length}/${computed.length})\n`;
  }
  if (current) {
    if (liveState.status === "at_home") {
      msg += `🎅🎶 *Santa is dancing at:* #${current.index + 1} ${current.family_name}\n`;
    } else {
      msg += `🛷 *Santa is moving to:* #${current.index + 1} ${current.family_name} (ETA ${current.arrivalFormatted})\n`;
    }
    msg += `📍 ${current.address}\n`;
  } else {
    msg += `🎉 All houses completed! Merry Christmas! 🎄\n`;
  }
  if (finalStop && !finalStop.visited && !(current && current.id === finalStop.id && liveState.status === "at_home")) {
    msg += `🍽️ *Final Stop ETA (${finalStop.family_name}):* ${finalStop.arrivalFormatted}\n`;
  }
  msg += `📲 Live Map: ${link}${savedPin ? ` (PIN: ${savedPin})` : ""}`;

  copyText(msg, `Copied! Select "${(wardPayload.ward_settings && wardPayload.ward_settings.whatsapp_group_name) || w.defaultWaGroup}" in WhatsApp`);
  openExternalAppUrl(`https://wa.me/?text=${encodeURIComponent(msg)}`);
}

function sendHostHeadsUp(houseIdOrFamily, legacyEtaStr, includeMapLinkOverride, includeAddressOverride) {
  const activeDay = getDays().find((d) => d.id === activeDayId);
  const houses = activeDay ? getDayHouses(activeDay.id) : [];
  const sched = activeDay ? calculateSchedule(activeDay, houses, { live: true }) : null;
  const target = sched ? sched.computed.find((s) => s.id === houseIdOrFamily) : null;
  const includeMap =
    typeof includeMapLinkOverride === "boolean"
      ? includeMapLinkOverride
      : prefs.includeHeadsUpMapLink !== false;
  const includeAddress =
    typeof includeAddressOverride === "boolean"
      ? includeAddressOverride
      : prefs.includeHeadsUpAddress === true;
  const savedPin = (localStorage.getItem(keyUserCode(activeWardId)) || "").trim();
  const mapLink = `${CFG.publicBaseUrl}?ward=${activeWardId}&view=map`;
  const mapLine = includeMap ? `\n🗺️ Track Santa Live: ${mapLink}${savedPin ? ` (PIN: ${savedPin})` : ""}` : "";

  if (!target) {
    // Legacy fallback if ever called with (familyName, etaStr)
    const fam = houseIdOrFamily || "Family";
    const eta = legacyEtaStr || "shortly";
    const fallbackMsg = `🎄🎅 Hi ${fam}! Christmas Carol is on the way with Santa — our current ETA to your home is ${eta}. See you soon! 🎶✨${mapLine}`;
    copyText(fallbackMsg, `Heads-up copied for ${fam}!`);
    openExternalAppUrl(`https://wa.me/?text=${encodeURIComponent(fallbackMsg)}`);
    return;
  }

  const liveState = resolveDayLiveState(activeDay, sched.computed, wardPayload && wardPayload.ward_settings);
  const upcoming = sched.computed.filter((s) => !s.visited);
  const currentStop =
    (liveState.stopId ? upcoming.find((s) => s.id === liveState.stopId) : null) || upcoming[0] || null;
  const stopsAway = currentStop ? Math.max(0, target.index - currentStop.index) : 0;
  const nowMs = getAdjustedNowMs();
  const nowMins = msToDayRelativeMins(nowMs, nowMs);

  let msg = "";
  if (stopsAway === 0 && liveState.status === "at_home") {
    msg = `🎄🎅 Hi ${target.family_name}! Christmas Carol with Santa has just arrived at your home! See you at the door! 🎶✨`;
  } else if (stopsAway === 0) {
    if (sched.isLiveAnchored) {
      const safeArr = Math.max(target.arrivalMins, nowMins + 2);
      const minsAway = Math.max(2, Math.round(safeArr - nowMins));
      msg = `🎄🎅 Hi ${target.family_name}! Christmas Carol with Santa is on the way to your home now — arriving in ~${minsAway} mins (around ${minutesToTimeStr(safeArr)}). See you soon! 🎶✨`;
    } else {
      msg = `🎄🎅 Hi ${target.family_name}! Christmas Carol with Santa is scheduled to start at your home around ${target.arrivalFormatted}. See you soon! 🎶✨`;
    }
  } else {
    const etaWindow = formatEtaWindow(target.arrivalMins, sched.isLiveAnchored ? nowMins : null);
    msg = `🎄🎅 Hi ${target.family_name}! Christmas Carol with Santa is ${stopsAway} ${stopsAway === 1 ? "stop" : "stops"} away — our current ETA to your home is ${etaWindow}. See you soon! 🎶✨`;
  }
  const addrText = includeAddress && target.address ? String(target.address).trim() : "";
  if (addrText) {
    msg += `\n📍 ${addrText}`;
  }
  msg += mapLine;

  copyText(msg, `Heads-up copied for ${target.family_name}!`);
  openExternalAppUrl(`https://wa.me/?text=${encodeURIComponent(msg)}`);
}

// ---------- Duplicate Family Name / Address Guard ----------

function normalizeDupKey(str) {
  return String(str || "")
    .toLowerCase()
    .replace(/[^a-z0-9]/g, "")
    .trim();
}

function findDuplicateHouse(familyName, address, excludeHouseId = null, excludedDayIds = []) {
  const fKey = normalizeDupKey(familyName);
  const aKey = normalizeDupKey(address);
  const all = (wardPayload && wardPayload.ward_houses) || [];
  for (const h of all) {
    if (excludeHouseId && h.id === excludeHouseId) continue;
    if (excludedDayIds && excludedDayIds.includes(h.carol_day_id)) continue;
    if (fKey && normalizeDupKey(h.family_name) === fKey) {
      return { field: "Family Name", existing: h };
    }
    if (aKey && normalizeDupKey(h.address) === aKey) {
      return { field: "Address", existing: h };
    }
  }
  return null;
}

// ---------- Add Unplanned New House (Full Day Route Optimization + Optional Supabase Sync) ----------

let addHouseOpenedFromMap = false;

function openAddHouseModal(fromMap = false) {
  addHouseOpenedFromMap = !!fromMap;
  document.getElementById("add-family").value = "";
  document.getElementById("add-address").value = "";
  document.getElementById("add-phone").value = "";
  document.getElementById("add-notes").value = "";
  document.getElementById("add-placement").value = "auto";

  const daySel = document.getElementById("add-day-select");
  if (daySel) {
    const days = getDays();
    daySel.innerHTML = days
      .map((d) => `<option value="${d.id}" ${d.id === activeDayId ? "selected" : ""}>${escapeHtml(d.label)}</option>`)
      .join("");
  }

  const syncBanner = document.getElementById("add-house-sync-banner");
  const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
  if (syncBanner) {
    syncBanner.classList.toggle("admin-live", isAdmin);
    syncBanner.textContent = isAdmin
      ? "🔐 Admin mode — saves to cloud & updates all phones immediately."
      : "📱 Local preview only — unlock 🔐 Admin to save for everyone.";
  }

  const statusEl = document.getElementById("add-house-status");
  statusEl.style.color = "var(--accent-sky)";
  statusEl.textContent = "Optimize mode re-sorts remaining stops so the new house fits the shortest overall route.";
  document.getElementById("add-house-modal").classList.add("open");
}

async function submitNewHouse() {
  const family_name = document.getElementById("add-family").value.trim();
  const address = document.getElementById("add-address").value.trim();
  const phone = document.getElementById("add-phone").value.trim();
  const notes = document.getElementById("add-notes").value.trim();
  const targetDayId = document.getElementById("add-day-select")?.value || activeDayId;
  const placement = document.getElementById("add-placement").value;
  const visit_mins = Math.max(5, parseInt(document.getElementById("add-visit-mins").value, 10) || 20);
  const statusEl = document.getElementById("add-house-status");
  const btn = document.getElementById("btn-add-house-submit");

  if (!family_name || !address) {
    statusEl.textContent = "Enter both Family Name and Street Address.";
    return;
  }

  const dup = findDuplicateHouse(family_name, address);
  if (dup) {
    statusEl.style.color = "var(--accent-crimson-soft)";
    statusEl.textContent = `Duplicate ${dup.field}: "${dup.existing.family_name}" is already in this ward's schedule.`;
    return;
  }
  statusEl.style.color = "var(--accent-sky)";

  btn.disabled = true;
  btn.textContent = "Optimizing...";
  statusEl.textContent = "Geocoding address & optimizing route for the day...";

  const coords = await window.CarolOptimizer.geocodeAddress(address);
  if (!coords) {
    const proceed = window.confirm(
      `Could not pinpoint "${address}" on the map.\n\nPress OK to save without a map pin, or Cancel to fix the street address.`
    );
    if (!proceed) {
      btn.disabled = false;
      btn.textContent = "Find Best Spot & Add";
      statusEl.style.color = "var(--accent-gold)";
      statusEl.textContent = "Check street spelling, city & ZIP, then try again.";
      return;
    }
  }

  let dayHouses = getDayHouses(targetDayId).map((h) => ({ ...h }));
  const newHouse = {
    id: `local-${Date.now()}`,
    ward_id: activeWardId,
    season_id: wardPayload.active_season ? wardPayload.active_season.id : null,
    carol_day_id: targetDayId,
    family_name,
    address,
    lat: coords ? coords.lat : null,
    lng: coords ? coords.lng : null,
    phone,
    notes: notes ? `✨ Added live • ${notes}` : "✨ Unplanned house added during carol",
    stop_role: null,
    stop_order: dayHouses.length,
    drive_mins: 5,
    distance_label: "Est. 5 min drive",
    visit_mins,
    visited: false,
    checked_in_at: null
  };

  const firstUnvisited = dayHouses.findIndex((h) => !h.visited);
  const hasEnd = dayHouses.length > 0 && dayHouses[dayHouses.length - 1].stop_role === "END";
  const maxSlot = hasEnd ? dayHouses.length - 1 : dayHouses.length;

  if (placement === "next") {
    const insertIdx = firstUnvisited === -1 ? maxSlot : firstUnvisited;
    dayHouses.splice(insertIdx, 0, newHouse);
  } else if (placement === "before-end") {
    dayHouses.splice(maxSlot, 0, newHouse);
  } else {
    // Full Day Route Optimization: keep already-visited stops locked at the front, optimize remaining stops + new house
    const visitedPrefix = firstUnvisited > 0 ? dayHouses.slice(0, firstUnvisited) : [];
    const unvisitedSuffix = firstUnvisited === -1 ? [] : dayHouses.slice(firstUnvisited);
    const optimizedSuffix = window.CarolOptimizer.optimizeDayHouses([...unvisitedSuffix, newHouse]);
    dayHouses = [...visitedPrefix, ...optimizedSuffix];
  }

  dayHouses = window.CarolOptimizer.recomputeLegEstimates(dayHouses, "afternoon");
  if (dayHouses.length >= 2) {
    await window.CarolOptimizer.refreshRouteLegsWithTraffic(dayHouses, "afternoon");
  }
  dayHouses.forEach((h, i) => (h.stop_order = i));
  const finalIdx = dayHouses.findIndex((h) => h.id === newHouse.id);

  // Merge back into wardPayload
  wardPayload.ward_houses = wardPayload.ward_houses
    .filter((h) => h.carol_day_id !== targetDayId)
    .concat(dayHouses);
  localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));

  // Sync to Supabase if Coordinator is unlocked
  let syncedToCloud = false;
  if (isCoordinatorActive() && sbClient && wardPayload.active_season) {
    const visitedKeys = new Map(
      dayHouses
        .filter((h) => h.visited)
        .map((h) => [normalizeDupKey(h.family_name) + "|" + normalizeDupKey(h.address), h.checked_in_at || new Date().toISOString()])
    );
    const { data, error } = await callRpcWithRetry("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: targetDayId,
      p_houses: dayHouses,
      p_replace_day: true
    });
    if (!error && data && data.ok) {
      syncedToCloud = true;
      await syncLiveStateSmart({ silent: true, forceFull: true });
      // Pre-008 fallback guard: if older admin_bulk_save_houses dropped visited flags, restore them!
      if (serverCapabilities.hasMigration008 === false && visitedKeys.size > 0) {
        const freshDayHouses = getDayHouses(targetDayId);
        for (const fh of freshDayHouses) {
          const k = normalizeDupKey(fh.family_name) + "|" + normalizeDupKey(fh.address);
          if (visitedKeys.has(k) && !fh.visited) {
            await callRpcWithRetry("admin_checkin_house", {
              p_ward_id: activeWardId,
              p_admin_code: adminSession.code,
              p_house_id: fh.id,
              p_visited: true,
              p_actual_timestamp: visitedKeys.get(k)
            }, { maxAttempts: 2, timeoutMs: 8000 });
          }
        }
        await syncLiveStateSmart({ silent: true, forceFull: true });
      }
      broadcastPiiFreeEtaShift(targetDayId, Math.max(0, finalIdx), new Date().toISOString(), { structure_changed: true });
    } else {
      showToast("⚠️ Could not save new house to server — check internet and retry");
    }
  }

  activeDayId = targetDayId;
  btn.disabled = false;
  btn.textContent = "Find Best Spot & Add";
  closeModal("add-house-modal");
  render();
  populateAdminControls();

  // If added from Map view, highlight the new house pin on the map immediately
  if (addHouseOpenedFromMap || snapshotOpen || mapFullscreen) {
    const freshDayHouses = getDayHouses(targetDayId);
    const saved = freshDayHouses.find(
      (h) => normalizeDupKey(h.family_name) === normalizeDupKey(family_name)
    );
    if (saved) selectMapPin(saved.id);
  }

  const targetLabel = (getDays().find((d) => d.id === targetDayId) || {}).label || "selected day";
  showToast(
    `✅ Added ${family_name} to ${targetLabel} at Stop #${finalIdx + 1}` +
      (syncedToCloud ? " (optimized & synced!)" : " (optimized locally)")
  );
}

// ---------- Songbook Integration ----------

const HIDDEN_BUILTIN_LANG = "__HIDDEN_BUILTIN__";

function keyHiddenBuiltins(wardId) {
  return `carol_hidden_songs_${wardId}`;
}

function getDbHiddenBuiltinIds() {
  const raw = (wardPayload && wardPayload.ward_songs) || [];
  return new Set(
    raw
      .filter((s) => s && s.lang === HIDDEN_BUILTIN_LANG)
      .map((s) => String(s.title || "").trim())
      .filter(Boolean)
  );
}

let syncingHiddenBuiltins = false;
async function syncLocalHiddenBuiltinsToCloud() {
  if (syncingHiddenBuiltins) return;
  if (!(adminSession.unlocked && adminSession.wardId === activeWardId && sbClient)) return;
  let localHidden = [];
  try {
    localHidden = JSON.parse(localStorage.getItem(keyHiddenBuiltins(activeWardId)) || "[]");
  } catch (e) {}
  if (!Array.isArray(localHidden) || !localHidden.length) return;

  const dbHidden = getDbHiddenBuiltinIds();
  const missing = localHidden.filter((id) => String(id).startsWith("builtin-") && !dbHidden.has(id));
  if (!missing.length) return;

  syncingHiddenBuiltins = true;
  try {
    let syncedCount = 0;
    for (const id of missing) {
      const { data } = await sbClient.rpc("admin_save_song", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_song: {
          title: id,
          lang: HIDDEN_BUILTIN_LANG,
          lyrics: `Hidden built-in song: ${id}`,
          karaoke_audio_url: "",
          source_url: ""
        }
      });
      if (data && data.ok) syncedCount++;
    }
    if (syncedCount > 0) {
      await syncActiveWardOnline(true);
      if (realtimeChannel) {
        realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
      }
      renderCurrentSongbook();
      renderAdminWardSongs();
      showToast(`Synced ${syncedCount} deleted song${syncedCount > 1 ? "s" : ""} to all ward devices!`);
    }
  } catch (e) {
    console.warn("Hidden builtin sync failed:", e);
  } finally {
    syncingHiddenBuiltins = false;
  }
}

function keySessionSongs(wardId) {
  return `carol_session_songs_${wardId}`;
}

function getSessionSongs() {
  try {
    return JSON.parse(sessionStorage.getItem(keySessionSongs(activeWardId)) || "[]");
  } catch (e) {
    return [];
  }
}

function saveSessionSong(songObj) {
  const list = getSessionSongs();
  const key = (songObj.title || "").trim().toLowerCase();
  const idx = list.findIndex((s) => (s.title || "").trim().toLowerCase() === key || (songObj.replacesId && s.replacesId === songObj.replacesId));
  if (idx !== -1) list[idx] = songObj;
  else list.push(songObj);
  try {
    sessionStorage.setItem(keySessionSongs(activeWardId), JSON.stringify(list));
  } catch (e) {}
}

function normalizeLyricsFingerprint(raw) {
  const cleaned =
    window.CarolSongbook && window.CarolSongbook.cleanLyrics
      ? window.CarolSongbook.cleanLyrics(raw || "")
      : String(raw || "");
  const compact = cleaned.toLowerCase().replace(/[\s.,!?;:'"()\-–—_…]+/g, "");
  if (!compact) return "";
  const hasMl = /[\u0D00-\u0D7F]/.test(compact);
  const hasEn = /[a-z]/.test(compact);
  const scriptTag = hasMl && hasEn ? "bi" : hasMl ? "ml" : "en";
  return `${scriptTag}:${compact.length}:${compact.slice(0, 64)}:${compact.slice(-24)}`;
}

function removeSessionSongByMatch(title, idOrReplacesId) {
  const list = getSessionSongs();
  const key = String(title || "").trim().toLowerCase();
  const filtered = list.filter((s) => {
    if (idOrReplacesId && (s.id === idOrReplacesId || s.replacesId === idOrReplacesId)) return false;
    if (key && String(s.title || "").trim().toLowerCase() === key) return false;
    return true;
  });
  if (filtered.length !== list.length) {
    try {
      sessionStorage.setItem(keySessionSongs(activeWardId), JSON.stringify(filtered));
    } catch (e) {}
  }
}

function getCombinedSongs() {
  const rawDbSongs = (wardPayload && wardPayload.ward_songs) || [];
  const dbHiddenIds = getDbHiddenBuiltinIds();
  const visibleDbRaw = rawDbSongs.filter((s) => s && s.lang !== HIDDEN_BUILTIN_LANG);
  // Deduplicate APPROVED DB rows by normalized title or lyrics fingerprint (keep the newest/latest edited copy)
  const seenDbTitles = new Set();
  const seenDbLyrics = new Set();
  const dbSongsRev = [];
  for (let i = visibleDbRaw.length - 1; i >= 0; i--) {
    const s = visibleDbRaw[i];
    const tKey = (s.title || "").trim().toLowerCase();
    const lKey = normalizeLyricsFingerprint(s.lyrics);
    if ((tKey && seenDbTitles.has(tKey)) || (lKey.length >= 20 && seenDbLyrics.has(lKey))) {
      continue;
    }
    if (tKey) seenDbTitles.add(tKey);
    if (lKey.length >= 20) seenDbLyrics.add(lKey);
    dbSongsRev.push(s);
  }
  const dbSongs = dbSongsRev.reverse();
  const sessionSongs = getSessionSongs();
  let localSongs = [];
  let hiddenIds = [];
  try {
    localSongs = JSON.parse(localStorage.getItem(keyLocalSongs(activeWardId)) || "[]");
    hiddenIds = JSON.parse(localStorage.getItem(keyHiddenBuiltins(activeWardId)) || "[]");
  } catch (e) {}

  // Drop session songs that have already been approved into dbSongs (matching title + lyrics, or non-edited title match)
  const dbTitles = new Set(dbSongs.map((s) => (s.title || "").trim().toLowerCase()));
  const dbTitleLyricsPairs = new Set(
    dbSongs.map((s) => `${(s.title || "").trim().toLowerCase()}||${normalizeLyricsFingerprint(s.lyrics)}`)
  );
  const dbLyricsKeys = new Set(
    dbSongs.map((s) => normalizeLyricsFingerprint(s.lyrics)).filter((k) => k.length >= 20)
  );
  const activeSession = sessionSongs.filter((s) => {
    const tKey = (s.title || "").trim().toLowerCase();
    const pairKey = `${tKey}||${normalizeLyricsFingerprint(s.lyrics)}`;
    if (dbTitleLyricsPairs.has(pairKey)) return false;
    return !dbTitles.has(tKey) || s.sessionEdited;
  });
  const sessionTitles = new Set(activeSession.map((s) => (s.title || "").trim().toLowerCase()));
  const sessionReplaces = new Set(activeSession.map((s) => s.replacesId).filter(Boolean));

  const wardBuiltins = (CFG.WARD_DEFAULT_SONGS && CFG.WARD_DEFAULT_SONGS[activeWardId]) || [];
  const builtins = [...CFG.DEFAULT_SONGS, ...wardBuiltins].filter((s) => {
    const lKey = normalizeLyricsFingerprint(s.lyrics);
    return (
      !hiddenIds.includes(s.id) &&
      !dbHiddenIds.has(s.id) &&
      !dbTitles.has((s.title || "").trim().toLowerCase()) &&
      !(lKey.length >= 20 && dbLyricsKeys.has(lKey)) &&
      !sessionTitles.has((s.title || "").trim().toLowerCase()) &&
      !sessionReplaces.has(s.id)
    );
  });
  const filteredDb = dbSongs.filter(
    (s) => !sessionTitles.has((s.title || "").trim().toLowerCase()) && !sessionReplaces.has(s.id)
  );
  return [...builtins, ...filteredDb, ...localSongs, ...activeSession];
}

function renderCurrentSongbook() {
  const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
  window.CarolSongbook.render(getCombinedSongs(), isAdmin);
}

function openSongbookModal() {
  acquireWakeLockIfEnabled();
  renderCurrentSongbook();
  loadPendingSongs();
  syncLocalHiddenBuiltinsToCloud();
  document.body.classList.add("sb-modal-open");
  document.getElementById("songbook-modal").classList.add("open");
  if (window.CarolSongbook && typeof window.CarolSongbook.onModalOpen === "function") {
    window.CarolSongbook.onModalOpen();
  }
}

function closeSongbookModal() {
  window.CarolSongbook.stopAudio();
  closeAddSongPanel();
  if (window.CarolSongbook.clearSearch) window.CarolSongbook.clearSearch(true);
  if (window.CarolSongbook.resetManglishView) window.CarolSongbook.resetManglishView();
  if (window.CarolSongbook.exitImmersive) window.CarolSongbook.exitImmersive(false);
  document.body.classList.remove("sb-modal-open");
  closeModal("songbook-modal");
}

function selectSongColor(colorKey) {
  const val = ["emerald", "sky", "gold", "rose", "purple"].includes(colorKey) ? colorKey : "";
  const hidden = document.getElementById("new-song-color");
  if (hidden) hidden.value = val;
  document.querySelectorAll("#song-color-picker [data-song-color]").forEach((btn) => {
    btn.classList.toggle("active", btn.getAttribute("data-song-color") === val);
  });
}

function encodeSongLangWithColor(colorKey, baseLang) {
  const valid = ["emerald", "sky", "gold", "rose", "purple"].includes(colorKey) ? colorKey : "";
  const base = (baseLang && String(baseLang).trim()) || "Custom";
  return valid ? `${base}|color:${valid}` : base;
}

let manglishUndoState = null;

function setManglishNotice(msg) {
  const el = document.getElementById("song-manglish-notice");
  if (!el) return;
  if (msg) {
    el.textContent = msg;
    el.style.display = "block";
  } else {
    el.textContent = "";
    el.style.display = "none";
  }
}

function toggleManglishActionBar(forceState) {
  const bar = document.getElementById("song-manglish-bar");
  const triggerBtn = document.getElementById("btn-editor-manglish");
  if (!bar) return;
  const open = typeof forceState === "boolean" ? forceState : bar.style.display === "none";
  if (open) {
    const raw = document.getElementById("new-song-lyrics")?.value || "";
    if (!window.MalayalamToManglish || !window.MalayalamToManglish.hasMalayalam(raw)) {
      bar.style.display = "none";
      if (triggerBtn) triggerBtn.setAttribute("aria-expanded", "false");
      return showToast("No Malayalam text found to convert");
    }
  }
  bar.style.display = open ? "flex" : "none";
  if (triggerBtn) triggerBtn.setAttribute("aria-expanded", open ? "true" : "false");
}

function clearManglishUndo() {
  manglishUndoState = null;
  const undoBtn = document.getElementById("btn-editor-manglish-undo");
  if (undoBtn) undoBtn.style.display = "none";
}

function checkSongTitleCollision() {
  const warnEl = document.getElementById("song-title-collision-warn");
  if (!warnEl) return;
  const editId = (document.getElementById("edit-song-id")?.value || "").trim();
  const title = (document.getElementById("new-song-title")?.value || "").trim().toLowerCase();
  if (!title) {
    warnEl.style.display = "none";
    warnEl.textContent = "";
    return;
  }
  const existing = getCombinedSongs().some(
    (s) => (s.title || "").trim().toLowerCase() === title && (!editId || s.id !== editId)
  );
  if (existing) {
    warnEl.textContent = "⚠ A song with this exact title already exists. Rename it (e.g., add '(Manglish)') to keep both songs.";
    warnEl.style.display = "block";
  } else {
    warnEl.style.display = "none";
    warnEl.textContent = "";
  }
}

function makeUniqueManglishTitle(baseTitle) {
  const existingTitles = new Set(getCombinedSongs().map((s) => (s.title || "").trim().toLowerCase()));
  const cleanBase = String(baseTitle || "").trim() || "Untitled Song";
  if (!existingTitles.has(cleanBase.toLowerCase())) return cleanBase;
  const stem = cleanBase.replace(/\s*\(Manglish(?:\s+\d+)?\)\s*$/i, "").trim() || cleanBase;
  const withTag = `${stem} (Manglish)`;
  if (!existingTitles.has(withTag.toLowerCase())) return withTag;
  let n = 2;
  while (existingTitles.has(`${stem} (Manglish ${n})`.toLowerCase())) n++;
  return `${stem} (Manglish ${n})`;
}

async function saveCurrentManglishView() {
  if (!window.MalayalamToManglish) return showToast("Manglish converter not loaded");
  const songs = getCombinedSongs();
  const idx = window.CarolSongbook.getActiveIdx();
  const current = songs[idx];
  if (!current) return showToast("No song selected");

  const rawTitle = String(current.title || "").trim();
  const rawLyrics = window.CarolSongbook.cleanLyrics(current.lyrics || "");
  if (!window.MalayalamToManglish.hasMalayalam(`${rawTitle}\n${rawLyrics}`)) {
    return showToast("This song is already in English / Manglish");
  }

  const convertedLyrics = window.MalayalamToManglish.convertText(rawLyrics);
  const titleHadMl = window.MalayalamToManglish.hasMalayalam(rawTitle);
  const strippedRawTitle = rawTitle.replace(/\s*\(Manglish(?:\s+\d+)?\)\s*$/i, "").trim() || rawTitle;
  const baseConvertedTitle = titleHadMl
    ? window.MalayalamToManglish.convertTitle(rawTitle)
    : `${strippedRawTitle} (Manglish)`;
  const uniqueTitle = makeUniqueManglishTitle(baseConvertedTitle);
  const existingColor = window.CarolSongbook.getSongColor ? window.CarolSongbook.getSongColor(current) : "";

  const editIdEl = document.getElementById("edit-song-id");
  const titleEl = document.getElementById("new-song-title");
  const lyricsEl = document.getElementById("new-song-lyrics");
  const audioEl = document.getElementById("new-song-audio");
  const urlEl = document.getElementById("new-song-url");
  const langBaseEl = document.getElementById("new-song-lang-base");

  if (editIdEl) editIdEl.value = "";
  if (titleEl) titleEl.value = uniqueTitle;
  if (lyricsEl) lyricsEl.value = convertedLyrics;
  if (audioEl) audioEl.value = current.karaoke_audio_url || "";
  if (urlEl) urlEl.value = current.source_url || "";
  if (langBaseEl) langBaseEl.value = "Manglish";
  selectSongColor(existingColor);

  await saveNewSong();
  if (window.CarolSongbook.resetManglishView) window.CarolSongbook.resetManglishView();
}

function convertCurrentSongToManglish() {
  if (!window.MalayalamToManglish) return showToast("Manglish converter not loaded");
  const songs = getCombinedSongs();
  const idx = window.CarolSongbook.getActiveIdx();
  const cur = songs[idx];
  if (!cur) return;

  const panel = document.getElementById("add-song-panel");
  const existingDraft = (document.getElementById("new-song-lyrics")?.value || "").trim();
  if (panel && panel.classList.contains("open") && existingDraft) {
    if (!window.confirm("Replace your current unsaved editor draft with the Manglish conversion?")) {
      return;
    }
  }

  const rawLyrics = window.CarolSongbook.cleanLyrics(cur.lyrics || "");
  const rawTitle = String(cur.title || "").trim();
  if (!window.MalayalamToManglish.hasMalayalam(`${rawTitle}\n${rawLyrics}`)) {
    return showToast("This song has no Malayalam text to convert");
  }

  const analysis = window.MalayalamToManglish.analyzeScript(rawLyrics);
  const convertedLyrics = window.MalayalamToManglish.convertText(rawLyrics);
  const titleHadMl = window.MalayalamToManglish.hasMalayalam(rawTitle);
  const strippedRawTitle = rawTitle.replace(/\s*\(Manglish(?:\s+\d+)?\)\s*$/i, "").trim() || rawTitle;
  const baseConvertedTitle = titleHadMl
    ? window.MalayalamToManglish.convertTitle(rawTitle)
    : `${strippedRawTitle} (Manglish)`;
  const uniqueTitle = makeUniqueManglishTitle(baseConvertedTitle);

  // Open editor in ADD mode (edit-song-id MUST be empty so the original Malayalam song stays intact)
  panel.classList.add("open");
  panel.classList.remove("editing-mode");
  panel.dataset.convertMode = "1";
  document.getElementById("edit-song-id").value = "";
  const langBaseEl = document.getElementById("new-song-lang-base");
  if (langBaseEl) langBaseEl.value = "Manglish";
  document.getElementById("new-song-title").value = uniqueTitle;
  document.getElementById("new-song-lyrics").value = convertedLyrics;
  document.getElementById("new-song-audio").value = cur.karaoke_audio_url || "";
  document.getElementById("new-song-url").value = cur.source_url || "";

  const curColor = window.CarolSongbook && window.CarolSongbook.getSongColor ? window.CarolSongbook.getSongColor(cur) : "";
  selectSongColor(curColor);
  clearManglishUndo();
  toggleManglishActionBar(false);

  const badgeEl = document.getElementById("song-editor-badge");
  const subEl = document.getElementById("song-editor-subtitle");
  if (badgeEl) badgeEl.textContent = "അ→Aa New Manglish Song";
  if (subEl) subEl.textContent = `From #${idx + 1} • ${rawTitle}`;

  setManglishNotice(
    analysis.isLikelyBilingual
      ? "✨ Converted Malayalam lines to Manglish. Note: the source song already had English/Manglish lines — please review and trim any duplicates before saving."
      : "✨ Auto-converted from Malayalam (offline). Review spellings, then tap Save to add as a new song — the original Malayalam song stays untouched."
  );

  const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
  const subGroup = document.getElementById("song-submitter-group");
  if (subGroup) subGroup.style.display = isAdmin ? "none" : "block";

  setSongExtrasOpen(false);
  updateSongEditorMeta();
  updateSongAudioStatus();
  checkSongTitleCollision();

  const noteEl = document.getElementById("song-submit-note");
  const btnEl = document.getElementById("btn-save-song");
  if (noteEl && btnEl) {
    if (isAdmin) {
      noteEl.textContent = "Admin mode: Adds as a new Manglish song & syncs to all ward members.";
      btnEl.textContent = "💾 Save Manglish Song";
    } else {
      noteEl.textContent = "Kept for your session & sent to your Ward Coordinator for approval.";
      btnEl.textContent = "📤 Submit Manglish Song";
    }
  }

  const sheet = document.querySelector("#songbook-modal .modal-sheet");
  if (sheet) sheet.scrollTop = 0;
  if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
  showToast("അ→Aa Converted to Manglish! Review & save as a new song.");
}

function convertEditorLyricsToManglish(mode) {
  if (!window.MalayalamToManglish) return showToast("Manglish converter not loaded");
  const ta = document.getElementById("new-song-lyrics");
  const titleEl = document.getElementById("new-song-title");
  const langBaseEl = document.getElementById("new-song-lang-base");
  if (!ta) return;

  const beforeLyrics = ta.value || "";
  if (!window.MalayalamToManglish.hasMalayalam(beforeLyrics)) {
    toggleManglishActionBar(false);
    return showToast("No Malayalam text found to convert");
  }

  const beforeTitle = titleEl ? titleEl.value : "";
  const beforeLangBase = langBaseEl ? langBaseEl.value : "Custom";

  const cleaned = window.CarolSongbook.cleanLyrics(beforeLyrics);
  const analysis = window.MalayalamToManglish.analyzeScript(cleaned);

  if (mode === "append") {
    const mlOnlyConverted = window.MalayalamToManglish.convertMalayalamLinesOnly(cleaned);
    if (!mlOnlyConverted) {
      toggleManglishActionBar(false);
      return showToast("No Malayalam lines found to append");
    }
    ta.value = `${cleaned}\n\n${mlOnlyConverted}`;
    if (langBaseEl) langBaseEl.value = "Custom";
    setManglishNotice(
      analysis.isLikelyBilingual
        ? "✨ Added Manglish for Malayalam lines below. Note: lyrics already had English/Manglish lines — review for any duplicates."
        : "✨ Added Manglish below Malayalam (supports bilingual Print Studio!). Tap ↩ Undo to revert."
    );
    showToast("✨ Added Manglish below Malayalam!");
  } else {
    const converted = window.MalayalamToManglish.convertText(cleaned);
    ta.value = converted;
    if (titleEl && window.MalayalamToManglish.hasMalayalam(beforeTitle)) {
      const editId = (document.getElementById("edit-song-id")?.value || "").trim();
      const convTitle = window.MalayalamToManglish.convertTitle(beforeTitle);
      titleEl.value = editId ? convTitle : makeUniqueManglishTitle(convTitle);
    }
    if (langBaseEl) langBaseEl.value = "Manglish";
    setManglishNotice(
      analysis.isLikelyBilingual
        ? "✨ Converted Malayalam lines to Manglish. Note: lyrics already had English/Manglish lines — review for any duplicates, or tap ↩ Undo."
        : "✨ Converted to Manglish (offline). Review spellings before saving, or tap ↩ Undo to restore Malayalam."
    );
    showToast("✨ Converted lyrics to Manglish!");
  }

  manglishUndoState = {
    title: beforeTitle,
    lyrics: beforeLyrics,
    langBase: beforeLangBase,
    afterLyrics: ta.value
  };

  toggleManglishActionBar(false);
  const undoBtn = document.getElementById("btn-editor-manglish-undo");
  if (undoBtn) undoBtn.style.display = "inline-flex";
  updateSongEditorMeta();
  checkSongTitleCollision();
}

function undoManglishConversion() {
  if (!manglishUndoState) return;
  const ta = document.getElementById("new-song-lyrics");
  const titleEl = document.getElementById("new-song-title");
  const langBaseEl = document.getElementById("new-song-lang-base");
  if (ta && manglishUndoState.afterLyrics && ta.value !== manglishUndoState.afterLyrics) {
    if (!window.confirm("Discard your manual edits and restore the previous Malayalam lyrics?")) {
      return;
    }
  }
  if (ta) ta.value = manglishUndoState.lyrics;
  if (titleEl) titleEl.value = manglishUndoState.title;
  if (langBaseEl) langBaseEl.value = manglishUndoState.langBase || "Custom";
  clearManglishUndo();
  setManglishNotice("");
  updateSongEditorMeta();
  checkSongTitleCollision();
  showToast("↩ Restored previous Malayalam lyrics");
}

function setSongExtrasOpen(open) {
  const body = document.getElementById("song-extras-body");
  const btn = document.getElementById("btn-song-extras-toggle");
  if (body) body.style.display = open ? "block" : "none";
  if (btn) btn.setAttribute("aria-expanded", open ? "true" : "false");
}

function toggleSongExtras() {
  const body = document.getElementById("song-extras-body");
  if (!body) return;
  setSongExtrasOpen(body.style.display === "none");
}

function updateSongAudioStatus() {
  const input = document.getElementById("new-song-audio");
  const badge = document.getElementById("song-audio-status");
  const summary = document.getElementById("song-extras-summary");
  const url = (input ? input.value : "").trim();
  const hasSource = Boolean((document.getElementById("new-song-url")?.value || "").trim());

  if (badge) {
    if (!url) {
      badge.textContent = "";
      badge.className = "song-audio-status";
    } else if (/(?:youtube\.com\/watch|youtu\.be\/|youtube\.com\/shorts|music\.youtube\.com)/i.test(url)) {
      badge.textContent = "✓ YouTube Audio";
      badge.className = "song-audio-status ok";
    } else if (/^https?:\/\/.+\.(?:mp3|m4a|ogg|wav)(\?.*)?$/i.test(url)) {
      badge.textContent = "✓ Direct Audio";
      badge.className = "song-audio-status ok";
    } else if (/^https?:\/\//i.test(url)) {
      badge.textContent = "✓ Audio URL";
      badge.className = "song-audio-status ok";
    } else {
      badge.textContent = "⚠ Use https:// link";
      badge.className = "song-audio-status warn";
    }
  }
  if (summary) {
    if (url) {
      summary.textContent = "🎵 Karaoke attached • Tap to edit URL / Audio";
    } else if (hasSource) {
      summary.textContent = "🔗 Source URL saved • Tap to edit / add Karaoke";
    } else {
      summary.textContent = "🔗 Import URL & 🎵 Karaoke Track (Optional)";
    }
  }
}

function updateSongEditorMeta() {
  const ta = document.getElementById("new-song-lyrics");
  const meta = document.getElementById("song-lyrics-meta");
  const mlBtn = document.getElementById("btn-editor-manglish");
  if (!ta || !meta) return;
  const raw = ta.value || "";
  const lines = raw.split(/\r?\n/).filter((l) => l.trim().length > 0).length;
  const hasMl = /[\u0D00-\u0D7F]/.test(raw);
  const hasEn = /[A-Za-z]/.test(raw);
  const scriptTag = hasMl && hasEn ? "ML + EN" : hasMl ? "Malayalam" : hasEn ? "English" : "";
  meta.textContent = `${lines} ${lines === 1 ? "line" : "lines"}${scriptTag ? ` • ${scriptTag}` : ""}`;
  if (mlBtn) {
    const converterReady =
      window.MalayalamToManglish && typeof window.MalayalamToManglish.hasMalayalam === "function";
    mlBtn.style.display = converterReady && hasMl ? "inline-flex" : "none";
  }
  if (!hasMl) {
    toggleManglishActionBar(false);
  }
}

function cleanEditorLyricsNow() {
  const ta = document.getElementById("new-song-lyrics");
  if (!ta) return;
  const before = ta.value || "";
  if (!before.trim()) return showToast("Paste or type lyrics first");
  const after = window.CarolSongbook.cleanLyrics(before);
  ta.value = after;
  updateSongEditorMeta();
  showToast(after !== before ? "✨ Cleaned lyrics & fixed Malayalam formatting!" : "✓ Lyrics already clean!");
}

function closeAddSongPanel() {
  const panel = document.getElementById("add-song-panel");
  if (panel) {
    panel.classList.remove("open", "editing-mode");
    delete panel.dataset.convertMode;
  }
  const editIdEl = document.getElementById("edit-song-id");
  if (editIdEl) editIdEl.value = "";
  const langBaseEl = document.getElementById("new-song-lang-base");
  if (langBaseEl) langBaseEl.value = "Custom";
  toggleManglishActionBar(false);
  clearManglishUndo();
  setManglishNotice("");
  const warnEl = document.getElementById("song-title-collision-warn");
  if (warnEl) warnEl.style.display = "none";
  if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
}

function toggleAddSongPanel() {
  const panel = document.getElementById("add-song-panel");
  const wasOpen = panel.classList.contains("open");
  const wasEditing = Boolean((document.getElementById("edit-song-id")?.value || "").trim());
  const wasConverting = panel.dataset.convertMode === "1";

  // If currently open in plain Add mode, close it; if closed OR open in Edit/Convert mode, switch cleanly to fresh Add mode!
  if (wasOpen && !wasEditing && !wasConverting) {
    closeAddSongPanel();
    return;
  }

  delete panel.dataset.convertMode;

  panel.classList.add("open");
  panel.classList.remove("editing-mode");
  document.getElementById("edit-song-id").value = "";
  const langBaseEl = document.getElementById("new-song-lang-base");
  if (langBaseEl) langBaseEl.value = "Custom";
  document.getElementById("new-song-url").value = "";
  document.getElementById("new-song-title").value = "";
  document.getElementById("new-song-audio").value = "";
  document.getElementById("new-song-lyrics").value = "";
  selectSongColor("");
  clearManglishUndo();
  toggleManglishActionBar(false);
  setManglishNotice("");
  checkSongTitleCollision();

  const badgeEl = document.getElementById("song-editor-badge");
  const subEl = document.getElementById("song-editor-subtitle");
  if (badgeEl) badgeEl.textContent = "➕ Add New Song";
  if (subEl) subEl.textContent = "";

  const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
  const subGroup = document.getElementById("song-submitter-group");
  if (subGroup) subGroup.style.display = isAdmin ? "none" : "block";

  // In Add mode, open Extras by default so URL Import (madely.us) is immediately ready
  setSongExtrasOpen(true);
  updateSongEditorMeta();
  updateSongAudioStatus();

  const noteEl = document.getElementById("song-submit-note");
  const btnEl = document.getElementById("btn-save-song");
  if (noteEl && btnEl) {
    if (isAdmin) {
      noteEl.textContent = "Admin mode: Syncs immediately to all ward members.";
      btnEl.textContent = "💾 Save & Sync to Ward";
    } else {
      noteEl.textContent = "Kept for your session & sent to your Ward Coordinator for approval.";
      btnEl.textContent = "📤 Submit for Approval";
    }
  }
  const sheet = document.querySelector("#songbook-modal .modal-sheet");
  if (sheet) sheet.scrollTop = 0;
  if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
}

let sbPrintScope = "all"; // "all" | "current" | "selected"
let sbPrintLang = "both-sep"; // "both-sep" | "ml" | "en"
let sbPrintSize = "standard"; // "standard" | "12pt" | "large"

function doesSongMatchPrintLang(song, langChoice) {
  if (!song) return false;
  const clean = (txt) =>
    window.CarolSongbook && window.CarolSongbook.cleanLyrics
      ? window.CarolSongbook.cleanLyrics(txt)
      : String(txt || "").replace(/\[\s*[FMA]\s*\]\s*/gi, "").trim();
  const cleaned = clean(song.lyrics || "");
  if (!cleaned) return false;
  const p = splitLyricsByScript(cleaned);
  if (langChoice === "ml") return Boolean(p.ml);
  if (langChoice === "en") return Boolean(p.en);
  return Boolean(p.ml || p.en);
}

function openSongbookPrintModal() {
  const songs = getCombinedSongs();
  if (!songs.length) return showToast("No songs available to print");

  const listEl = document.getElementById("sb-select-songs-list");
  if (listEl) {
    listEl.innerHTML = songs
      .map((s, i) => {
        const c = window.CarolSongbook && window.CarolSongbook.getSongColor ? window.CarolSongbook.getSongColor(s) : "";
        const dotHtml = c ? `<span class="song-color-dot song-dot-${c}" aria-hidden="true"></span>` : "";
        return `
          <label class="sb-select-item checked">
            <input type="checkbox" value="${i}" checked onchange="updatePrintSelectedCount()" />
            ${dotHtml}
            <span class="sb-select-num">#${i + 1}</span>
            <span class="sb-select-title">${escapeHtml(s.title || `Song ${i + 1}`)}</span>
          </label>
        `;
      })
      .join("");
  }

  sbPrintScope = "all";
  syncSongbookPrintModalUI();
  document.getElementById("songbook-print-modal").classList.add("open");
}

function setSongbookPrintScope(scope) {
  sbPrintScope = scope;
  syncSongbookPrintModalUI();
}

function setSongbookPrintLang(lang) {
  sbPrintLang = lang;
  syncSongbookPrintModalUI();
}

function setSongbookPrintSize(size) {
  sbPrintSize = size;
  syncSongbookPrintModalUI();
}

function setAllPrintSongsSelected(checked) {
  const boxes = document.querySelectorAll('#sb-select-songs-list input[type="checkbox"]');
  boxes.forEach((b) => {
    b.checked = Boolean(checked);
  });
  updatePrintSelectedCount();
}

function updatePrintSelectedCount() {
  const songs = getCombinedSongs();
  const items = Array.from(document.querySelectorAll("#sb-select-songs-list .sb-select-item"));
  let selectedCount = 0;
  let matchingSelectedCount = 0;
  items.forEach((lbl, i) => {
    const cb = lbl.querySelector('input[type="checkbox"]');
    const isChk = Boolean(cb && cb.checked);
    const matchesLang = doesSongMatchPrintLang(songs[i], sbPrintLang);
    lbl.classList.toggle("checked", isChk);
    lbl.classList.toggle("lang-mismatch", !matchesLang);
    if (isChk) {
      selectedCount++;
      if (matchesLang) matchingSelectedCount++;
    }
  });
  const countEl = document.getElementById("sb-selected-count");
  const pickSub = document.getElementById("sb-scope-pick-sub");
  if (countEl) {
    countEl.textContent =
      matchingSelectedCount !== selectedCount
        ? `${matchingSelectedCount} match (${selectedCount} picked)`
        : `${selectedCount} of ${items.length} picked`;
  }
  if (pickSub) pickSub.textContent = sbPrintScope === "selected" ? `${matchingSelectedCount} picked` : "Custom list";
  updateSongbookPrintGoButton(matchingSelectedCount);
}

function updateSongbookPrintGoButton(matchingPickedOverride) {
  const btn = document.getElementById("btn-sb-print-go");
  if (!btn) return;
  const songs = getCombinedSongs();
  const sizeTag = sbPrintSize === "12pt" ? " • 12pt" : sbPrintSize === "large" ? " • 14pt" : "";
  const langTag =
    sbPrintLang === "ml" ? " Malayalam" : sbPrintLang === "en" ? " English" : "";

  if (sbPrintScope === "current") {
    const idx = window.CarolSongbook ? window.CarolSongbook.getActiveIdx() : 0;
    const cur = songs[idx] || songs[0];
    const shortTitle = cur ? String(cur.title || "").slice(0, 22) : "Song";
    const matches = doesSongMatchPrintLang(cur, sbPrintLang);
    btn.disabled = !matches;
    btn.textContent = matches
      ? `🖨️ Print #${idx + 1} ${shortTitle}${cur && String(cur.title || "").length > 22 ? "…" : ""}${sizeTag}`
      : `No${langTag} lyrics in #${idx + 1}`;
  } else if (sbPrintScope === "selected") {
    let picked = matchingPickedOverride;
    if (typeof picked !== "number") {
      picked = Array.from(document.querySelectorAll('#sb-select-songs-list input[type="checkbox"]:checked'))
        .map((el) => parseInt(el.value, 10))
        .filter((idx) => doesSongMatchPrintLang(songs[idx], sbPrintLang)).length;
    }
    btn.disabled = picked === 0;
    btn.textContent =
      picked === 0
        ? `✨ No matching${langTag} songs picked`
        : `🖨️ Print ${picked}${langTag} ${picked === 1 ? "Song" : "Songs"}${sizeTag}`;
  } else {
    const matchingAll = songs.filter((s) => doesSongMatchPrintLang(s, sbPrintLang)).length;
    btn.disabled = matchingAll === 0;
    btn.textContent =
      matchingAll === 0
        ? `No${langTag} songs available`
        : `🖨️ Print ${matchingAll}${langTag} ${matchingAll === 1 ? "Song" : "Songs"}${sizeTag}`;
  }
}

function syncSongbookPrintModalUI() {
  const songs = getCombinedSongs();
  const bothCount = songs.filter((s) => doesSongMatchPrintLang(s, "both-sep")).length;
  const mlCount = songs.filter((s) => doesSongMatchPrintLang(s, "ml")).length;
  const enCount = songs.filter((s) => doesSongMatchPrintLang(s, "en")).length;
  const activeCount = sbPrintLang === "ml" ? mlCount : sbPrintLang === "en" ? enCount : bothCount;

  const allSub = document.getElementById("sb-scope-all-sub");
  if (allSub) allSub.textContent = `${activeCount} ${activeCount === 1 ? "song" : "songs"}`;
  const bothSub = document.getElementById("sb-lang-both-sub");
  if (bothSub) bothSub.textContent = `ML + EN (${bothCount})`;
  const mlSub = document.getElementById("sb-lang-ml-sub");
  if (mlSub) mlSub.textContent = `${mlCount} ${mlCount === 1 ? "song" : "songs"}`;
  const enSub = document.getElementById("sb-lang-en-sub");
  if (enSub) enSub.textContent = `${enCount} ${enCount === 1 ? "song" : "songs"}`;

  document.querySelectorAll("[data-sb-scope]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-sb-scope") === sbPrintScope);
  });
  document.querySelectorAll("[data-sb-lang]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-sb-lang") === sbPrintLang);
  });
  document.querySelectorAll("[data-sb-size]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-sb-size") === sbPrintSize);
  });

  const panel = document.getElementById("sb-select-songs-panel");
  if (panel) panel.style.display = sbPrintScope === "selected" ? "block" : "none";

  const preview = document.getElementById("sb-current-song-preview");
  if (preview) {
    if (sbPrintScope === "current") {
      const idx = window.CarolSongbook ? window.CarolSongbook.getActiveIdx() : 0;
      const cur = songs[idx] || songs[0];
      preview.textContent = cur ? `📄 Currently open: #${idx + 1} ${cur.title}` : "";
      preview.style.display = cur ? "block" : "none";
    } else {
      preview.style.display = "none";
    }
  }

  updatePrintSelectedCount();
}

function executeSongbookPrint() {
  printSongbook(sbPrintScope);
}

function hasRealLyrics(text, script) {
  const letterRe = script === "ml" ? /[\u0D00-\u0D7F]/ : /[A-Za-z]/;
  const metaOnlyRe = /^\s*[\(\[]?\s*(song|tune|lyrics|music|singer|movie|film|album|by|credits?|source|note)\s*[:\-–—]/i;
  const validLines = String(text || "")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && letterRe.test(l) && !metaOnlyRe.test(l));
  return validLines.length >= 2;
}

function splitLyricsByScript(cleanedLyrics) {
  const lines = String(cleanedLyrics || "").split(/\r?\n/);
  const ml = [];
  const en = [];
  let lastLang = null;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) {
      if (lastLang === "ml" && ml.length && ml[ml.length - 1] !== "") ml.push("");
      else if (lastLang === "en" && en.length && en[en.length - 1] !== "") en.push("");
      continue;
    }
    if (/[\u0D00-\u0D7F]/.test(trimmed)) {
      ml.push(trimmed);
      lastLang = "ml";
    } else if (/[A-Za-z]/.test(trimmed)) {
      en.push(trimmed);
      lastLang = "en";
    } else {
      if (lastLang === "ml") ml.push(trimmed);
      else en.push(trimmed);
    }
  }

  const trimArr = (arr) => arr.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  const rawMl = trimArr(ml);
  const rawEn = trimArr(en);
  // Ignore stray 1-line credit/tune notes (e.g. "(Song: ... by:") so empty songs never print in the wrong language!
  const mlText = hasRealLyrics(rawMl, "ml") ? rawMl : "";
  const enText = hasRealLyrics(rawEn, "en") ? rawEn : "";
  return {
    ml: mlText,
    en: enText,
    isBilingual: Boolean(mlText && enText)
  };
}

function renderPrintableLyricsHtml(cleanedLyrics, langChoice, lyricsClass) {
  const parts = splitLyricsByScript(cleanedLyrics);
  if (langChoice === "ml") {
    const text = parts.ml || cleanedLyrics;
    return `<div class="${lyricsClass}">${escapeHtml(text)}</div>`;
  }
  if (langChoice === "en") {
    const text = parts.en || cleanedLyrics;
    return `<div class="${lyricsClass}">${escapeHtml(text)}</div>`;
  }
  // "both-sep": if bilingual, cleanly separate Malayalam and English/Manglish into two distinct sections
  if (parts.isBilingual) {
    return `
      <div class="sb-script-section">
        <div class="sb-script-label">മലയാളം</div>
        <div class="${lyricsClass}">${escapeHtml(parts.ml)}</div>
      </div>
      <div class="sb-script-section sb-script-en">
        <div class="sb-script-label">English / Manglish</div>
        <div class="${lyricsClass}">${escapeHtml(parts.en)}</div>
      </div>
    `;
  }
  return `<div class="${lyricsClass}">${escapeHtml(cleanedLyrics)}</div>`;
}

function estimateVisualLines(text, maxUnits = 47) {
  return String(text || "")
    .split(/\r?\n/)
    .reduce((sum, line) => {
      const trimmed = line.trim();
      if (!trimmed) return sum + 1.0; // Blank stanza line = 1 full visual line in pre-line
      // Calibrated to actual 3.8in print column at 10.2pt: ~47 Latin chars or ~31 Malayalam chars per line
      let units = 0;
      for (let i = 0; i < trimmed.length; i++) {
        const code = trimmed.charCodeAt(i);
        units += code >= 0x0d00 && code <= 0x0d7f ? 1.52 : 1.0;
      }
      return sum + Math.max(1, Math.ceil(units / maxUnits));
    }, 0);
}

function splitTextIntoTwoCols(text) {
  const cleanText = String(text || "").trim();
  const stanzas = cleanText.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);
  if (stanzas.length >= 2) {
    const weights = stanzas.map((st) => estimateVisualLines(st) + 1);
    const total = weights.reduce((a, b) => a + b, 0);
    let bestIdx = 1;
    let bestDiff = Infinity;
    let acc = 0;
    for (let i = 0; i < stanzas.length - 1; i++) {
      acc += weights[i];
      const diff = Math.abs(total / 2 - acc);
      if (diff < bestDiff) {
        bestDiff = diff;
        bestIdx = i + 1;
      }
    }
    return [stanzas.slice(0, bestIdx).join("\n\n"), stanzas.slice(bestIdx).join("\n\n")];
  }
  const lines = cleanText.split(/\r?\n/);
  const mid = Math.ceil(lines.length / 2);
  return [lines.slice(0, mid).join("\n"), lines.slice(mid).join("\n")];
}

function renderTwoColSplitHtml(cleanedLyrics, langChoice, lyricsClass) {
  const parts = splitLyricsByScript(cleanedLyrics);
  // Bilingual in "both-sep" -> Malayalam in Col 1, English/Manglish in Col 2 side-by-side!
  if (langChoice === "both-sep" && parts.isBilingual) {
    return `
      <div class="sb-2col-split">
        <div class="sb-2col-pane">
          <div class="sb-script-label">മലയാളം</div>
          <div class="${lyricsClass}">${escapeHtml(parts.ml)}</div>
        </div>
        <div class="sb-2col-pane sb-2col-right">
          <div class="sb-script-label">English / Manglish</div>
          <div class="${lyricsClass}">${escapeHtml(parts.en)}</div>
        </div>
      </div>
    `;
  }
  const targetText =
    langChoice === "ml"
      ? (parts.ml || cleanedLyrics)
      : langChoice === "en"
      ? (parts.en || cleanedLyrics)
      : cleanedLyrics;
  const [col1, col2] = splitTextIntoTwoCols(targetText);
  if (!col2) {
    return `<div class="${lyricsClass}">${escapeHtml(col1)}</div>`;
  }
  return `
    <div class="sb-2col-split">
      <div class="sb-2col-pane"><div class="${lyricsClass}">${escapeHtml(col1)}</div></div>
      <div class="sb-2col-pane sb-2col-right"><div class="${lyricsClass}">${escapeHtml(col2)}</div></div>
    </div>
  `;
}

function getPrintableSongTitle(song, cleanedLyrics, langChoice) {
  const rawTitle = String((song && song.title) || "").trim();
  if (langChoice !== "en" || !/[\u0D00-\u0D7F]/.test(rawTitle)) {
    return rawTitle;
  }
  // 1. If the title itself contains an English part (e.g., "മലയാളം (English)" or "മലയാളം - English")
  const latinInTitle = rawTitle.replace(/[\u0D00-\u0D7F]+/g, " ").replace(/[()\[\]–—\-:|/]+/g, " ").replace(/\s+/g, " ").trim();
  if (latinInTitle.length >= 3 && /[A-Za-z]{3,}/.test(latinInTitle)) {
    return latinInTitle;
  }
  // 2. Derive clean English/Manglish title from the first line of the song's English/Manglish lyrics
  const parts = splitLyricsByScript(cleanedLyrics);
  if (parts.en) {
    const firstLine = parts.en.split(/\r?\n/).map((l) => l.trim()).find((l) => /[A-Za-z]{2,}/.test(l));
    if (firstLine) {
      let cleanLine = firstLine.replace(/[,.;:!?"'()]+$/g, "").trim();
      if (cleanLine.length > 44) {
        cleanLine = cleanLine.slice(0, 44).replace(/\s+\S*$/, "").trim();
      }
      if (cleanLine) return cleanLine;
    }
  }
  // 3. Fallback: title-case slug from source_url if present (e.g. madely.us/lyrics/yahoodhiyayile-oru-gramathil/)
  if (song && song.source_url) {
    const slugMatch = String(song.source_url).match(/\/([a-z0-9-]+)\/?$/i);
    if (slugMatch) {
      return slugMatch[1]
        .split("-")
        .filter(Boolean)
        .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ");
    }
  }
  return rawTitle;
}

function createPrintMeasureSandbox(extraClass = "") {
  const host = document.createElement("div");
  host.className = `sb-measure-sandbox sb-print-mode${extraClass ? ` ${extraClass}` : ""}`;
  host.setAttribute("aria-hidden", "true");
  document.body.appendChild(host);

  // Measure exact usable printable height (9.85in out of Letter's 10.38in -> ~51px safe cushion, also fits A4!)
  const probe = document.createElement("div");
  probe.style.height = "9.85in";
  host.appendChild(probe);
  const pageHeightPx = Math.floor(probe.getBoundingClientRect().height) || 945;
  host.innerHTML = "";

  const slot = document.createElement("div");
  host.appendChild(slot);

  return {
    pageHeightPx,
    measureHtml(html) {
      slot.innerHTML = html;
      return Math.ceil(slot.getBoundingClientRect().height);
    },
    destroy() {
      host.remove();
    }
  };
}

function buildOptimalTwoColSpread(sandbox, cleanedLyrics, langChoice, lyricsClass) {
  const parts = splitLyricsByScript(cleanedLyrics);
  if (langChoice === "both-sep" && parts.isBilingual) {
    return renderTwoColSplitHtml(cleanedLyrics, langChoice, lyricsClass);
  }
  const targetText =
    langChoice === "ml"
      ? (parts.ml || cleanedLyrics)
      : langChoice === "en"
      ? (parts.en || cleanedLyrics)
      : cleanedLyrics;
  const cleanText = String(targetText || "").trim();
  const stanzas = cleanText.split(/\n\s*\n/).map((s) => s.trim()).filter(Boolean);

  if (stanzas.length < 2) {
    return renderTwoColSplitHtml(cleanedLyrics, langChoice, lyricsClass);
  }

  // Start near heuristic midpoint and check neighboring stanza split points in real DOM for exact min height!
  const weights = stanzas.map((st) => estimateVisualLines(st) + 1);
  const total = weights.reduce((a, b) => a + b, 0);
  let midIdx = 1;
  let bestDiff = Infinity;
  let acc = 0;
  for (let i = 0; i < stanzas.length - 1; i++) {
    acc += weights[i];
    const diff = Math.abs(total / 2 - acc);
    if (diff < bestDiff) {
      bestDiff = diff;
      midIdx = i + 1;
    }
  }

  const candidates = [];
  for (let k = Math.max(1, midIdx - 1); k <= Math.min(stanzas.length - 1, midIdx + 1); k++) {
    candidates.push(k);
  }

  let bestHtml = "";
  let bestPx = Infinity;
  for (const k of candidates) {
    const col1 = stanzas.slice(0, k).join("\n\n");
    const col2 = stanzas.slice(k).join("\n\n");
    const html = `
      <div class="sb-2col-split">
        <div class="sb-2col-pane"><div class="${lyricsClass}">${escapeHtml(col1)}</div></div>
        <div class="sb-2col-pane sb-2col-right"><div class="${lyricsClass}">${escapeHtml(col2)}</div></div>
      </div>
    `;
    const px = sandbox.measureHtml(html);
    if (px < bestPx) {
      bestPx = px;
      bestHtml = html;
    }
  }
  return bestHtml || renderTwoColSplitHtml(cleanedLyrics, langChoice, lyricsClass);
}

function printSongbook(mode = "all") {
  const songs = getCombinedSongs();
  if (!songs.length) return showToast("No songs available to print");

  let selectedIdxSet = null;
  if (mode === "selected") {
    const checked = Array.from(document.querySelectorAll('#sb-select-songs-list input[type="checkbox"]:checked'))
      .map((el) => parseInt(el.value, 10))
      .filter((n) => Number.isInteger(n) && n >= 0 && n < songs.length);
    if (!checked.length) return showToast("Select at least 1 song to print");
    selectedIdxSet = new Set(checked);
  }

  closeModal("songbook-print-modal");

  const sheet = document.getElementById("print-backup-sheet");
  if (!sheet) return window.print();

  const langChoice = sbPrintLang || "both-sep";
  const langLabel =
    langChoice === "ml"
      ? "Malayalam"
      : langChoice === "en"
      ? "English / Manglish"
      : "Malayalam & English";

  const sizeChoice = sbPrintSize || "standard";
  const sizeClass = sizeChoice === "12pt" ? "sb-size-12" : sizeChoice === "large" ? "sb-size-large" : "";
  const sizeLabel = sizeChoice === "12pt" ? "12pt Print" : sizeChoice === "large" ? "Large Print (14pt)" : "";

  const clean = (txt) => (window.CarolSongbook && window.CarolSongbook.cleanLyrics ? window.CarolSongbook.cleanLyrics(txt) : String(txt || "").replace(/\[\s*[FMA]\s*\]\s*/gi, "").trim());
  const w = CFG.WARDS[activeWardId];
  const seasonName = (wardPayload && wardPayload.active_season && wardPayload.active_season.name) || "Christmas Carol";
  const printedAt = new Date().toLocaleDateString([], { month: "short", day: "numeric", year: "numeric" });

  const emblemSvg = `
    <svg width="26" height="26" viewBox="0 0 24 24" fill="none" aria-hidden="true">
      <path d="M12 1.2L13.3 5.2L17.2 6.2L13.3 7.2L12 11.2L10.7 7.2L6.8 6.2L10.7 5.2L12 1.2Z" fill="#B45309" />
      <polygon points="12,8.5 7,15.5 17,15.5" fill="#065F46" />
      <polygon points="12,12.5 5,20.5 19,20.5" fill="#047857" />
      <rect x="11" y="20.5" width="2" height="2.3" rx="0.6" fill="#92400E" />
    </svg>
  `;

  const sandbox = createPrintMeasureSandbox(sizeClass);
  try {
    const PAGE_PX = sandbox.pageHeightPx;

    if (mode === "current") {
      const idx = window.CarolSongbook.getActiveIdx();
      const s = songs[idx] || songs[0];
      const songNum = idx + 1;
      const lyrics = clean(s.lyrics || "");
      const displayTitle = getPrintableSongTitle(s, lyrics, langChoice);
      const lyricsHtml = buildOptimalTwoColSpread(sandbox, lyrics, langChoice, "sb-single-lyrics");

      const buildSingleHtml = (tierCls) => `
        <div class="sb-single-wrap ${tierCls}">
          <div class="sb-print-cover">
            <div class="sb-cover-top">
              ${emblemSvg}
              <div>
                <div class="sb-cover-church">${escapeHtml(CFG.churchName)}</div>
                <div class="sb-cover-title">${escapeHtml(seasonName)} Songbook — ${escapeHtml(w.full)}</div>
              </div>
            </div>
            <div class="sb-cover-meta">1-Page 2-Col Sheet • #${songNum} • ${escapeHtml(langLabel)}${sizeLabel ? ` • ${escapeHtml(sizeLabel)}` : ""}</div>
          </div>
          <div class="sb-single-card">
            <div class="sb-single-head">
              <span class="sb-num-badge">${songNum}</span>
              <h1 class="sb-single-title">${escapeHtml(displayTitle)}</h1>
            </div>
            <div class="sb-single-body">${lyricsHtml}</div>
          </div>
          <div class="sb-print-footer">
            <span>${escapeHtml(w.full)} • ${escapeHtml(seasonName)}</span>
            <span>Printed ${escapeHtml(printedAt)}</span>
          </div>
        </div>
      `;

      // Automatically pick the largest readable font tier that fits cleanly on 1 single page!
      let finalHtml = buildSingleHtml("");
      if (sandbox.measureHtml(finalHtml) > PAGE_PX) {
        finalHtml = buildSingleHtml("sb-single-compact");
        if (sandbox.measureHtml(finalHtml) > PAGE_PX) {
          finalHtml = buildSingleHtml("sb-single-ultra");
        }
      }
      sheet.innerHTML = finalHtml;
    } else {
      const SPREAD_GAP_PX = 17; // 8px padding-bottom + 1px dashed border + 8px margin-bottom
      const COL_SONG_GAP_PX = 17;

      const buildTwoColCard = (item, splitHtml, tierCls = "") => `
        <article class="sb-long-song-card ${tierCls}">
          <div class="sb-song-head">
            <span class="sb-num-badge">${item.num}</span>
            <h2 class="sb-song-title">${escapeHtml(item.displayTitle)}</h2>
          </div>
          ${splitHtml}
        </article>
      `;

      const buildColSong = (item, scriptChoice) => {
        const lyricsHtml = renderPrintableLyricsHtml(item.cleaned, scriptChoice, "sb-song-lyrics");
        return `
          <article class="sb-col-song">
            <div class="sb-song-head">
              <span class="sb-num-badge">${item.num}</span>
              <h2 class="sb-song-title">${escapeHtml(item.displayTitle)}</h2>
            </div>
            ${lyricsHtml}
          </article>
        `;
      };

      // Reusable Section Packer (scales cleanly to ANY number of songs & ANY number of lines!)
      const buildSectionHtml = ({ scriptChoice, sectionTitleSuffix, metaPrefix, startNewPage }) => {
        const filtered = songs
          .map((s, i) => {
            if (selectedIdxSet && !selectedIdxSet.has(i)) return null;
            const cleaned = clean(s.lyrics || "");
            return { song: s, num: i + 1, cleaned, displayTitle: getPrintableSongTitle(s, cleaned, scriptChoice) };
          })
          .filter((item) => {
            if (!item || !item.cleaned || !item.displayTitle) return false;
            const p = splitLyricsByScript(item.cleaned);
            if (scriptChoice === "ml") return Boolean(p.ml);
            if (scriptChoice === "en") return Boolean(p.en);
            return Boolean(p.ml || p.en);
          });

        if (!filtered.length) return "";

        const tocHtml = filtered
          .map((item) => `<span class="sb-toc-item"><strong>${item.num}.</strong> ${escapeHtml(item.displayTitle)}</span>`)
          .join("");

        const coverAndTocHtml = `
          <div class="sb-print-cover">
            <div class="sb-cover-top">
              ${emblemSvg}
              <div>
                <div class="sb-cover-church">${escapeHtml(CFG.churchName)}</div>
                <div class="sb-cover-title">${escapeHtml(seasonName)} Songbook — ${escapeHtml(w.full)}${sectionTitleSuffix ? ` (${escapeHtml(sectionTitleSuffix)})` : ""}</div>
              </div>
            </div>
            <div class="sb-cover-meta">${selectedIdxSet ? "Selected • " : ""}${metaPrefix ? `${escapeHtml(metaPrefix)} • ` : ""}${sizeLabel ? `${escapeHtml(sizeLabel)} • ` : ""}${filtered.length} ${filtered.length === 1 ? "Song" : "Songs"} • ${escapeHtml(printedAt)}</div>
          </div>
          <div class="sb-toc">${tocHtml}</div>
        `;

        const coverTocPx = sandbox.measureHtml(coverAndTocHtml);
        // If a massive 100+ song TOC leaves < 160px on Page 1, start songs cleanly on the next page
        const tocFillsPage1 = PAGE_PX - coverTocPx - 8 < 160;
        const PAGE1_PX = tocFillsPage1 ? PAGE_PX : Math.max(180, PAGE_PX - coverTocPx - 8);

        const measured = filtered.map((item) => {
          const colSongHtml = buildColSong(item, scriptChoice);
          const singleColPx = sandbox.measureHtml(
            `<div class="sb-cols-band"><div class="sb-col-pane sb-col-left">${colSongHtml}</div><div class="sb-col-pane sb-col-right sb-col-empty"></div></div>`
          );

          const splitHtml = buildOptimalTwoColSpread(sandbox, item.cleaned, scriptChoice, "sb-song-lyrics");
          let twoColHtml = buildTwoColCard(item, splitHtml, "");
          let twoColPx = sandbox.measureHtml(twoColHtml);

          // Adaptive font-tier fallback ONLY if a marathon song exceeds 1 full page
          if (twoColPx > PAGE_PX) {
            twoColHtml = buildTwoColCard(item, splitHtml, "sb-dense");
            twoColPx = sandbox.measureHtml(twoColHtml);
            if (twoColPx > PAGE_PX) {
              twoColHtml = buildTwoColCard(item, splitHtml, "sb-ultra-dense");
              twoColPx = sandbox.measureHtml(twoColHtml);
              // Extreme 150+ line song guard: allow graceful multi-page flow instead of clipping
              if (twoColPx > PAGE_PX) {
                twoColHtml = buildTwoColCard(item, splitHtml, "sb-ultra-dense sb-allow-split");
              }
            }
          }
          return { item, num: item.num, colSongHtml, singleColPx, twoColHtml, twoColPx };
        });

        // Baseline page count (compact 2-col spread packing for >43% songs) so we GUARANTEE zero page increase!
        const computeBaselinePageCount = () => {
          const blocks = [];
          const shorts = [];
          for (const m of measured) {
            if (m.singleColPx <= PAGE_PX * 0.43) shorts.push(m);
            else blocks.push({ heightPx: m.twoColPx, orderNum: m.num });
          }
          shorts.sort((a, b) => b.singleColPx - a.singleColPx || a.num - b.num);
          for (let i = 0; i < shorts.length; i += 2) {
            const pair = shorts.slice(i, i + 2);
            if (pair.length === 1) {
              const s = pair[0];
              blocks.push({ heightPx: s.twoColPx < s.singleColPx * 0.78 ? s.twoColPx : s.singleColPx, orderNum: s.num });
            } else {
              blocks.push({ heightPx: Math.max(pair[0].singleColPx, pair[1].singleColPx), orderNum: Math.min(pair[0].num, pair[1].num) });
            }
          }
          blocks.sort((a, b) => b.heightPx - a.heightPx || a.orderNum - b.orderNum);
          const pgs = [{ usedPx: 0, budgetPx: PAGE1_PX, count: 0 }];
          for (const b of blocks) {
            let bestPg = null;
            let bestSlack = Infinity;
            for (const pg of pgs) {
              const needed = b.heightPx + (pg.count > 0 ? SPREAD_GAP_PX : 0);
              const slack = pg.budgetPx - (pg.usedPx + needed);
              if (slack >= 0 && slack < bestSlack) {
                bestSlack = slack;
                bestPg = pg;
              }
            }
            if (bestPg) {
              bestPg.usedPx += b.heightPx + (bestPg.count > 0 ? SPREAD_GAP_PX : 0);
              bestPg.count++;
            } else {
              pgs.push({ usedPx: b.heightPx, budgetPx: PAGE_PX, count: 1 });
            }
          }
          return pgs.filter((p) => p.count > 0).length;
        };

        // Single-Column-Preferred Hybrid Packer:
        // Each page holds optional full-width 2-col spreads PLUS independent Left & Right single-column song stacks!
        const packHybrid = (forceTwoColSet) => {
          const spreads = [];
          const oneCols = [];
          for (const m of measured) {
            if (m.singleColPx > PAGE_PX || forceTwoColSet.has(m.num)) spreads.push(m);
            else oneCols.push(m);
          }
          spreads.sort((a, b) => b.twoColPx - a.twoColPx || a.num - b.num);
          oneCols.sort((a, b) => b.singleColPx - a.singleColPx || a.num - b.num);

          const makePage = (budgetPx) => ({
            budgetPx,
            spreads: [],
            spreadUsedPx: 0,
            leftCol: [],
            leftUsedPx: 0,
            rightCol: [],
            rightUsedPx: 0
          });
          const availColHeight = (pg) => {
            const usedBySpreads = pg.spreads.length > 0 ? pg.spreadUsedPx + SPREAD_GAP_PX : 0;
            return Math.max(0, pg.budgetPx - usedBySpreads);
          };
          const pgs = [makePage(PAGE1_PX)];

          // 1. Place mandatory 2-col spreads (BFD)
          for (const sp of spreads) {
            let bestPg = null;
            let bestSlack = Infinity;
            for (const pg of pgs) {
              const needed = sp.twoColPx + (pg.spreads.length > 0 ? SPREAD_GAP_PX : 0);
              const slack = pg.budgetPx - (pg.spreadUsedPx + needed);
              if (slack >= 0 && slack < bestSlack) {
                bestSlack = slack;
                bestPg = pg;
              }
            }
            if (bestPg) {
              bestPg.spreadUsedPx += sp.twoColPx + (bestPg.spreads.length > 0 ? SPREAD_GAP_PX : 0);
              bestPg.spreads.push(sp);
            } else {
              const pg = makePage(PAGE_PX);
              pg.spreads.push(sp);
              pg.spreadUsedPx = sp.twoColPx;
              pgs.push(pg);
            }
          }

          // 2. Place all 1-col songs into Left or Right columns of existing pages (BFD across both columns!)
          for (const oc of oneCols) {
            let bestTarget = null;
            for (const pg of pgs) {
              const colBudget = availColHeight(pg);
              for (const side of ["left", "right"]) {
                const used = side === "left" ? pg.leftUsedPx : pg.rightUsedPx;
                const count = side === "left" ? pg.leftCol.length : pg.rightCol.length;
                const needed = oc.singleColPx + (count > 0 ? COL_SONG_GAP_PX : 0);
                const slack = colBudget - (used + needed);
                if (slack >= 0 && (!bestTarget || slack < bestTarget.slack)) {
                  bestTarget = { pg, side, slack, needed };
                }
              }
            }
            if (bestTarget) {
              if (bestTarget.side === "left") {
                bestTarget.pg.leftCol.push(oc);
                bestTarget.pg.leftUsedPx += bestTarget.needed;
              } else {
                bestTarget.pg.rightCol.push(oc);
                bestTarget.pg.rightUsedPx += bestTarget.needed;
              }
            } else {
              const pg = makePage(PAGE_PX);
              pg.leftCol.push(oc);
              pg.leftUsedPx = oc.singleColPx;
              pgs.push(pg);
            }
          }

          // Safety net: ensure Section Page 1 is never empty (when TOC left room on Page 1)
          const isEmpty = (pg) => pg.spreads.length === 0 && pg.leftCol.length === 0 && pg.rightCol.length === 0;
          if (!tocFillsPage1 && isEmpty(pgs[0]) && pgs.length > 1) {
            let moved = false;
            for (let i = pgs.length - 1; i >= 1 && !moved; i--) {
              if (pgs[i].leftCol.length > 0) {
                pgs[0].leftCol.push(pgs[i].leftCol.pop());
                moved = true;
              } else if (pgs[i].spreads.length > 0) {
                pgs[0].spreads.push(pgs[i].spreads.pop());
                moved = true;
              }
            }
          }
          return pgs.filter((p) => !isEmpty(p));
        };

        const baselineCount = computeBaselinePageCount();
        const forceTwoCol = new Set();
        let packedPages = packHybrid(forceTwoCol);

        // Zero-Page-Increase Guarantee: convert only minimum 1-col songs to 2-col if needed to match baseline page count
        let safetyCap = measured.length;
        while (packedPages.length > baselineCount && safetyCap-- > 0) {
          const remaining = measured.filter((m) => m.singleColPx <= PAGE_PX && !forceTwoCol.has(m.num));
          if (!remaining.length) break;
          let chosen = null;
          let chosenPages = null;
          for (const m of remaining) {
            const nextSet = new Set(forceTwoCol);
            nextSet.add(m.num);
            const trial = packHybrid(nextSet);
            if (
              !chosenPages ||
              trial.length < chosenPages.length ||
              (trial.length === chosenPages.length && m.twoColPx < chosen.twoColPx)
            ) {
              chosen = m;
              chosenPages = trial;
            }
          }
          if (!chosen) break;
          forceTwoCol.add(chosen.num);
          packedPages = chosenPages;
        }

        // Per-Page Single-Column Upgrade Pass: upgrade any remaining 2-col spreads on a page to 1-col if they fit with 0 extra pages!
        for (const pg of packedPages) {
          if (pg.spreads.length === 2 && pg.leftCol.length === 0 && pg.rightCol.length === 0) {
            const [a, b] = pg.spreads;
            if (a.singleColPx <= pg.budgetPx && b.singleColPx <= pg.budgetPx) {
              pg.spreads = [];
              pg.leftCol = [a];
              pg.rightCol = [b];
              continue;
            }
          }
          if (pg.spreads.length === 1) {
            const sp = pg.spreads[0];
            const allOneCols = [...pg.leftCol, ...pg.rightCol];
            const oneColsTotal = allOneCols.reduce((sum, oc, i) => sum + oc.singleColPx + (i > 0 ? COL_SONG_GAP_PX : 0), 0);
            if (sp.singleColPx <= pg.budgetPx && oneColsTotal <= pg.budgetPx) {
              pg.spreads = [];
              pg.leftCol = [sp];
              pg.rightCol = allOneCols;
            }
          }
        }

        // Natural ascending song order within each page & column
        const rowHtmlParts = packedPages.map((pg, idx) => {
          pg.spreads.sort((a, b) => a.num - b.num);
          pg.leftCol.sort((a, b) => a.num - b.num);
          pg.rightCol.sort((a, b) => a.num - b.num);
          if (pg.leftCol.length && pg.rightCol.length && pg.rightCol[0].num < pg.leftCol[0].num) {
            const tmp = pg.leftCol;
            pg.leftCol = pg.rightCol;
            pg.rightCol = tmp;
          }
          const spreadsHtml = pg.spreads.map((s) => s.twoColHtml).join("");
          const colsHtml =
            pg.leftCol.length || pg.rightCol.length
              ? `
                <div class="sb-cols-band">
                  <div class="sb-col-pane sb-col-left">${pg.leftCol.map((s) => s.colSongHtml).join("")}</div>
                  <div class="sb-col-pane sb-col-right ${pg.rightCol.length ? "" : "sb-col-empty"}">${pg.rightCol.map((s) => s.colSongHtml).join("")}</div>
                </div>
              `
              : "";
          const innerHtml = `${spreadsHtml}${colsHtml}`;
          // Auto-upscale font (10.2pt -> 10.8pt) ONLY in default Standard mode on pages with breathing room
          const hasDense = innerHtml.includes("sb-dense") || innerHtml.includes("sb-ultra-dense");
          const canUpscale =
            sizeChoice === "standard" &&
            !hasDense &&
            sandbox.measureHtml(`<div class="sb-packed-page sb-page-large">${innerHtml}</div>`) <= pg.budgetPx;
          const needsBreak = idx > 0 || tocFillsPage1;
          return `<div class="sb-packed-page ${needsBreak ? "pb-page-break" : ""} ${canUpscale ? "sb-page-large" : ""}">${innerHtml}</div>`;
        });

        return `
          <section class="sb-booklet-section ${startNewPage ? "pb-page-break" : ""}">
            ${coverAndTocHtml}
            <div class="sb-grid-booklet">${rowHtmlParts.join("")}</div>
          </section>
        `;
      };

      let sectionsHtml = "";
      if (langChoice === "both-sep") {
        // Section 1: Malayalam | Section 2: English / Manglish (starts on a clean new page!)
        const mlSection = buildSectionHtml({
          scriptChoice: "ml",
          sectionTitleSuffix: "മലയാളം",
          metaPrefix: "Section 1 • Malayalam",
          startNewPage: false
        });
        const enSection = buildSectionHtml({
          scriptChoice: "en",
          sectionTitleSuffix: "English / Manglish",
          metaPrefix: mlSection ? "Section 2 • English / Manglish" : "English / Manglish",
          startNewPage: Boolean(mlSection)
        });
        sectionsHtml = `${mlSection}${enSection}`;
      } else {
        sectionsHtml = buildSectionHtml({
          scriptChoice: langChoice,
          sectionTitleSuffix: "",
          metaPrefix: langLabel,
          startNewPage: false
        });
      }

      if (!sectionsHtml) {
        return showToast(`No songs found with ${langLabel} lyrics`);
      }

      sheet.innerHTML = `
        <div class="sb-booklet-wrap">
          ${sectionsHtml}
          <div class="sb-print-footer">
            <span>St. Mary's Syro Malabar Catholic Church • ${escapeHtml(w.full)}</span>
            <span>Merry Christmas &amp; Joyful Caroling</span>
          </div>
        </div>
      `;
    }
  } finally {
    sandbox.destroy();
  }

  sheet.classList.remove("sb-size-12", "sb-size-large");
  sheet.classList.add("sb-print-mode");
  if (sizeClass) sheet.classList.add(sizeClass);
  document.documentElement.classList.add("printing-songbook");
  window.addEventListener(
    "afterprint",
    () => {
      document.documentElement.classList.remove("printing-songbook");
      sheet.classList.remove("sb-size-12", "sb-size-large");
    },
    { once: true }
  );
  setTimeout(() => window.print(), 70);
}

function openEditCurrentSong() {
  const songs = getCombinedSongs();
  const idx = window.CarolSongbook.getActiveIdx();
  const cur = songs[idx];
  if (!cur) return;

  document.getElementById("edit-song-id").value = cur.id || "";
  const langBaseEl = document.getElementById("new-song-lang-base");
  if (langBaseEl) {
    const existingBase = String(cur.lang || "Custom").split("|")[0].trim() || "Custom";
    langBaseEl.value = existingBase;
  }
  document.getElementById("new-song-url").value = cur.source_url || "";
  document.getElementById("new-song-title").value = cur.title || "";
  document.getElementById("new-song-audio").value = cur.karaoke_audio_url || "";
  document.getElementById("new-song-lyrics").value = window.CarolSongbook.cleanLyrics(cur.lyrics || "");
  const curColor = window.CarolSongbook && window.CarolSongbook.getSongColor ? window.CarolSongbook.getSongColor(cur) : "";
  selectSongColor(curColor);
  clearManglishUndo();
  toggleManglishActionBar(false);
  setManglishNotice("");
  checkSongTitleCollision();

  const badgeEl = document.getElementById("song-editor-badge");
  const subEl = document.getElementById("song-editor-subtitle");
  if (badgeEl) badgeEl.textContent = `✏️ Editing #${idx + 1}`;
  if (subEl) subEl.textContent = cur.title || "";

  const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
  const subGroup = document.getElementById("song-submitter-group");
  if (subGroup) subGroup.style.display = isAdmin ? "none" : "block";

  // In Edit mode, collapse Optional Extras so Title + Color + Lyrics fit on 1 mobile screen!
  setSongExtrasOpen(false);
  updateSongEditorMeta();
  updateSongAudioStatus();

  const noteEl = document.getElementById("song-submit-note");
  const btnEl = document.getElementById("btn-save-song");
  if (isAdmin) {
    if (noteEl) noteEl.textContent = "Admin edit: updates sync immediately to all ward members.";
    if (btnEl) btnEl.textContent = "💾 Update & Sync Song";
  } else {
    if (noteEl) noteEl.textContent = "Your edit stays active for your session and is sent to the Coordinator.";
    if (btnEl) btnEl.textContent = "📤 Keep & Send for Approval";
  }

  const panel = document.getElementById("add-song-panel");
  panel.classList.add("open", "editing-mode");
  const sheet = document.querySelector("#songbook-modal .modal-sheet");
  if (sheet) sheet.scrollTop = 0;
  if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
}

async function fetchLyricsFromUrl() {
  const urlInput = document.getElementById("new-song-url");
  const statusEl = document.getElementById("fetch-lyrics-status");
  const btn = document.getElementById("btn-fetch-lyrics");
  let url = (urlInput.value || "").trim();
  if (!url) {
    statusEl.textContent = "Please paste a lyrics webpage URL first.";
    return;
  }
  if (!/^https?:\/\//i.test(url)) {
    url = "https://" + url;
    urlInput.value = url;
  }

  btn.disabled = true;
  btn.textContent = "Fetching...";
  statusEl.textContent = "Extracting title, lyrics & checking for karaoke audio track...";

  try {
    const res = await window.CarolSongbook.fetchFromUrl(url);
    if (res.title) document.getElementById("new-song-title").value = res.title;
    if (res.karaoke_audio_url) document.getElementById("new-song-audio").value = res.karaoke_audio_url;
    const cleanedImported = window.CarolSongbook.cleanLyrics(res.lyrics || "");
    document.getElementById("new-song-lyrics").value = cleanedImported;
    const langBaseEl = document.getElementById("new-song-lang-base");
    if (langBaseEl) langBaseEl.value = "Custom";
    clearManglishUndo();
    toggleManglishActionBar(false);
    setManglishNotice("");
    updateSongEditorMeta();
    updateSongAudioStatus();
    checkSongTitleCollision();
    const isBilingual =
      window.MalayalamToManglish && window.MalayalamToManglish.analyzeScript(cleanedImported).isLikelyBilingual;
    statusEl.textContent = res.karaoke_audio_url
      ? "✓ Lyrics + Karaoke Audio Track detected! Review & tap Save."
      : isBilingual
      ? "✓ Bilingual Malayalam + Manglish lyrics imported! Review & tap Save."
      : "✓ Lyrics imported! Review & tap Save to Songbook.";
  } catch (e) {
    statusEl.textContent = "Could not fetch URL automatically — paste lyrics directly below.";
  } finally {
    btn.disabled = false;
    btn.textContent = "Fetch";
  }
}

let savingSongInFlight = false;
async function saveNewSong() {
  if (savingSongInFlight) return;
  const editId = (document.getElementById("edit-song-id")?.value || "").trim();
  const title = document.getElementById("new-song-title").value.trim();
  const lyrics = window.CarolSongbook.cleanLyrics(document.getElementById("new-song-lyrics").value);
  const karaoke_audio_url = document.getElementById("new-song-audio").value.trim();
  const source_url = document.getElementById("new-song-url").value.trim();
  const submitted_by = (document.getElementById("new-song-submitter")?.value || "").trim() || "Ward Member";
  const songColor = (document.getElementById("new-song-color")?.value || "").trim();
  const langBase = (document.getElementById("new-song-lang-base")?.value || "Custom").trim();
  const encodedLang = encodeSongLangWithColor(songColor, langBase);
  if (!title || !lyrics) return showToast("Enter both title and lyrics");

  // Guard against accidental title overwrite when adding a new song (e.g., Manglish copy)
  if (!editId) {
    const duplicateSong = getCombinedSongs().find(
      (s) => (s.title || "").trim().toLowerCase() === title.toLowerCase()
    );
    if (duplicateSong) {
      const replaceOk = window.confirm(
        `A song titled "${duplicateSong.title}" already exists.\n\nPress OK to replace it, or Cancel to rename your new song (e.g., add "(Manglish)") so both songs are kept.`
      );
      if (!replaceOk) {
        document.getElementById("new-song-title")?.focus();
        return;
      }
    }
  }

  const saveBtn = document.getElementById("btn-save-song");
  const prevBtnText = saveBtn ? saveBtn.textContent : "";
  savingSongInFlight = true;
  if (saveBtn) {
    saveBtn.disabled = true;
    saveBtn.textContent = "Saving…";
  }

  try {
    const isAdmin = adminSession.unlocked && adminSession.wardId === activeWardId;
    const cachedUserCode = localStorage.getItem(keyUserCode(activeWardId));

    if (isAdmin && sbClient) {
      const { data, error } = await sbClient.rpc("admin_save_song", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_song: { title, lang: encodedLang, lyrics, karaoke_audio_url, source_url }
      });
      if (!error && data && data.ok) {
        // Cleanly retire the old version so renaming never duplicates the song
        if (editId && editId.startsWith("builtin-")) {
          let hiddenIds = [];
          try { hiddenIds = JSON.parse(localStorage.getItem(keyHiddenBuiltins(activeWardId)) || "[]"); } catch (e) {}
          if (!hiddenIds.includes(editId)) {
            hiddenIds.push(editId);
            localStorage.setItem(keyHiddenBuiltins(activeWardId), JSON.stringify(hiddenIds));
          }
          const dbHidden = getDbHiddenBuiltinIds();
          if (!dbHidden.has(editId)) {
            await sbClient.rpc("admin_save_song", {
              p_ward_id: activeWardId,
              p_admin_code: adminSession.code,
              p_song: {
                title: editId,
                lang: HIDDEN_BUILTIN_LANG,
                lyrics: `Renamed built-in song: ${editId} -> ${title}`,
                karaoke_audio_url: "",
                source_url: ""
              }
            });
          }
        } else if (editId && editId.startsWith("local-")) {
          try {
            const localSongs = JSON.parse(localStorage.getItem(keyLocalSongs(activeWardId)) || "[]").filter((s) => s.id !== editId);
            localStorage.setItem(keyLocalSongs(activeWardId), JSON.stringify(localSongs));
          } catch (e) {}
        } else if (editId && !editId.startsWith("session-song-")) {
          await sbClient.rpc("admin_delete_song", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_song_id: editId
          });
        }
        removeSessionSongByMatch(title, editId);
        await syncActiveWardOnline(true);
        if (realtimeChannel) {
          realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
        }
        await loadPendingSongs();
        const all = getCombinedSongs();
        const newIdx = all.findIndex((s) => s.title === title);
        if (window.CarolSongbook.clearSearch) window.CarolSongbook.clearSearch(false);
        window.CarolSongbook.setActiveIdx(newIdx !== -1 ? newIdx : all.length - 1);
        renderCurrentSongbook();
        renderAdminWardSongs();
        showToast(editId ? `Updated "${title}" & synced to ward!` : `Published "${title}" to all ward members!`);
      } else {
        return showToast(`Save failed: ${(error && error.message) || (data && data.error) || "Error"}`);
      }
    } else {
      // Regular ward member: ALWAYS keep the added/edited song for this user's session immediately
      saveSessionSong({
        id: `session-song-${Date.now()}`,
        replacesId: editId || null,
        title,
        lang: encodedLang,
        lyrics,
        karaoke_audio_url,
        source_url,
        sessionPending: true,
        sessionEdited: !!editId
      });

      const all = getCombinedSongs();
      const selIdx = all.findIndex((s) => s.title === title);
      if (window.CarolSongbook.clearSearch) window.CarolSongbook.clearSearch(false);
      window.CarolSongbook.setActiveIdx(selIdx !== -1 ? selIdx : all.length - 1);
      renderCurrentSongbook();

      // Also send to Supabase for Coordinator approval so everyone gets it once approved
      if (sbClient && cachedUserCode) {
        const { data, error } = await sbClient.rpc("submit_ward_song", {
          p_ward_id: activeWardId,
          p_user_code: cachedUserCode,
          p_song: { title, lang: encodedLang, lyrics, karaoke_audio_url, source_url, submitted_by }
        });
        if (!error && data && data.ok) {
          if (realtimeChannel) {
            realtimeChannel.send({ type: "broadcast", event: "song_submitted", payload: { ward_id: activeWardId, title } });
          }
          showToast(`✓ Kept for your session & sent "${title}" for Coordinator approval!`);
        } else {
          const errMsg = (error && error.message) || (data && data.error) || "";
          const isMissingRpc = /function|does not exist|404/i.test(errMsg);
          showToast(
            isMissingRpc
              ? `Kept "${title}" for your session (Coordinator approval needs migration 007 in Supabase)`
              : `Kept "${title}" for your session (could not sync online right now)`
          );
        }
      } else {
        showToast(`Kept "${title}" for your session`);
      }
    }

    document.getElementById("edit-song-id").value = "";
    document.getElementById("new-song-url").value = "";
    document.getElementById("new-song-title").value = "";
    document.getElementById("new-song-audio").value = "";
    document.getElementById("new-song-lyrics").value = "";
    selectSongColor("");
    if (document.getElementById("new-song-submitter")) document.getElementById("new-song-submitter").value = "";
    closeAddSongPanel();
    const sheet = document.querySelector("#songbook-modal .modal-sheet");
    if (sheet) sheet.scrollTop = 0;
    const lyricsBox = document.getElementById("song-lyrics-box");
    if (lyricsBox) lyricsBox.scrollTop = 0;
    if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
  } catch (err) {
    console.error("saveNewSong error:", err);
    showToast("Could not save song online — check your connection and try again.");
  } finally {
    savingSongInFlight = false;
    if (saveBtn) {
      saveBtn.disabled = false;
      saveBtn.textContent = prevBtnText || "Save to Songbook";
    }
  }
}

async function deleteCurrentSong() {
  const songs = getCombinedSongs();
  const cur = songs[window.CarolSongbook.getActiveIdx()];
  if (!cur) return;
  if (!window.confirm(`Delete "${cur.title}" from the Songbook?`)) return;

  if (cur.sessionPending) {
    const remaining = getSessionSongs().filter((s) => s.id !== cur.id);
    sessionStorage.setItem(keySessionSongs(activeWardId), JSON.stringify(remaining));
  } else if (String(cur.id).startsWith("builtin-")) {
    let hiddenIds = [];
    try { hiddenIds = JSON.parse(localStorage.getItem(keyHiddenBuiltins(activeWardId)) || "[]"); } catch (e) {}
    if (!hiddenIds.includes(cur.id)) hiddenIds.push(cur.id);
    localStorage.setItem(keyHiddenBuiltins(activeWardId), JSON.stringify(hiddenIds));

    if (adminSession.unlocked && adminSession.wardId === activeWardId && sbClient) {
      const dbHidden = getDbHiddenBuiltinIds();
      if (!dbHidden.has(cur.id)) {
        const { data } = await sbClient.rpc("admin_save_song", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_song: {
            title: cur.id,
            lang: HIDDEN_BUILTIN_LANG,
            lyrics: `Hidden built-in song: ${cur.title || cur.id}`,
            karaoke_audio_url: "",
            source_url: ""
          }
        });
        if (!(data && data.ok)) {
          showToast(`Deleted locally, but backend sync failed: ${(data && data.error) || "Error"}`);
        } else {
          await syncActiveWardOnline(true);
          if (realtimeChannel) {
            realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
          }
        }
      }
    }
  } else if (cur.localOnly) {
    const localSongs = JSON.parse(localStorage.getItem(keyLocalSongs(activeWardId)) || "[]").filter((s) => s.id !== cur.id);
    localStorage.setItem(keyLocalSongs(activeWardId), JSON.stringify(localSongs));
  } else if (adminSession.unlocked && adminSession.wardId === activeWardId && sbClient) {
    const { data } = await sbClient.rpc("admin_delete_song", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_song_id: cur.id
    });
    if (!(data && data.ok)) {
      return showToast(`Delete failed: ${(data && data.error) || "Error"}`);
    }
    await syncActiveWardOnline(true);
    if (realtimeChannel) {
      realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
    }
  }
  window.CarolSongbook.setActiveIdx(0);
  renderCurrentSongbook();
  renderAdminWardSongs();
  showToast(
    adminSession.unlocked && adminSession.wardId === activeWardId && sbClient
      ? `Deleted "${cur.title}" & synced to all ward devices!`
      : `Deleted "${cur.title}"`
  );
}

function renderAdminWardSongs() {
  const el = document.getElementById("admin-ward-songs-list");
  if (!el) return;
  const dbSongs = ((wardPayload && wardPayload.ward_songs) || []).filter((s) => s && s.lang !== HIDDEN_BUILTIN_LANG);
  if (!dbSongs.length) {
    el.innerHTML = `<p class="helper-text">No custom shared songs added for this ward yet.</p>`;
    return;
  }
  el.innerHTML = dbSongs
    .map(
      (s) => `
      <div class="admin-item-row">
        <div class="admin-item-main">
          <div class="admin-item-name">🎵 ${escapeHtml(s.title)}</div>
          <div class="admin-item-sub">${s.karaoke_audio_url ? "Has Karaoke Track • " : ""}${escapeHtml((s.lyrics || "").slice(0, 60))}...</div>
        </div>
        <div class="admin-item-btns">
          <button class="mini-btn danger" onclick="adminDeleteSongById('${s.id}', '${escapeJs(s.title)}')">🗑️ Delete</button>
        </div>
      </div>
    `
    )
    .join("");
}

async function adminDeleteSongById(songId, title) {
  if (!window.confirm(`Delete shared song "${title}" for all ward members?`)) return;
  const { data } = await sbClient.rpc("admin_delete_song", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_song_id: songId
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    renderAdminWardSongs();
    if (realtimeChannel) {
      realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
    }
    showToast(`Deleted "${title}" for all ward members`);
  }
}

let cachedPendingSongs = [];

async function loadPendingSongs() {
  const panel = document.getElementById("songbook-pending-panel");
  const listEl = document.getElementById("songbook-pending-list");
  const titleEl = document.getElementById("songbook-pending-title");
  if (!panel || !listEl) return;

  if (!adminSession.unlocked || adminSession.wardId !== activeWardId || !sbClient) {
    panel.style.display = "none";
    cachedPendingSongs = [];
    return;
  }

  let dbPending = [];
  try {
    const { data, error } = await sbClient.rpc("admin_list_pending_songs", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code
    });
    if (!error && data && data.ok) {
      dbPending = (data.pending_songs || []).map((s) => ({ ...s, _source: "db" }));
    }
  } catch (e) {}

  // Also include local sessionPending songs (e.g. edits/adds made before unlocking Coordinator mode or without migration 007)
  const dbPendingTitles = new Set(dbPending.map((s) => String(s.title || "").trim().toLowerCase()));
  const sessionPendingList = getSessionSongs()
    .filter((s) => s && s.sessionPending && !dbPendingTitles.has(String(s.title || "").trim().toLowerCase()))
    .map((s) => ({ ...s, _source: "session" }));

  const list = [...dbPending, ...sessionPendingList];
  cachedPendingSongs = list;
  if (!list.length) {
    panel.style.display = "none";
    if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
    return;
  }

  if (titleEl) titleEl.textContent = `🔔 Pending Song Approvals (${list.length})`;
  panel.style.display = "block";
  listEl.innerHTML = list
    .map(
      (s, idx) => `
      <div class="admin-item-row">
        <div class="admin-item-main">
          <div class="admin-item-name">🎵 ${escapeHtml(s.title)} ${s.karaoke_audio_url ? "🎧" : ""}${s._source === "session" ? ` <span style="font-size:0.7rem;color:var(--accent-gold);">(Unsynced Draft)</span>` : ""}</div>
          <div class="admin-item-sub">By ${escapeHtml(s.submitted_by || (s._source === "session" ? "This Device" : "Ward Member"))} • ${escapeHtml((s.lyrics || "").slice(0, 75))}...</div>
        </div>
        <div class="admin-item-btns">
          <button class="mini-btn" onclick="previewPendingSong(${idx})">👁️ Preview</button>
          <button class="mini-btn mint" onclick="approveOrRejectSong(${idx}, true)">✅ Approve</button>
          <button class="mini-btn danger" onclick="approveOrRejectSong(${idx}, false)">❌ Reject</button>
        </div>
      </div>
    `
    )
    .join("");
  if (window.CarolSongbook && window.CarolSongbook.syncChromeLayout) window.CarolSongbook.syncChromeLayout();
}

function previewPendingSong(idx) {
  const s = cachedPendingSongs[idx];
  if (!s) return;
  const box = document.getElementById("song-lyrics-box");
  if (box) {
    box.textContent = `[PENDING PREVIEW: ${s.title}]\nSubmitted by: ${s.submitted_by || "Ward Member"}${s.karaoke_audio_url ? `\nKaraoke URL: ${s.karaoke_audio_url}` : ""}\n\n${s.lyrics || ""}`;
  }
  showToast(`Previewing "${s.title}" below`);
}

async function approveOrRejectSong(idx, approve) {
  const s = cachedPendingSongs[idx];
  if (!s) return;
  const title = s.title || "Song";

  if (s._source === "session") {
    if (approve) {
      const { data } = await sbClient.rpc("admin_save_song", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_song: {
          title: s.title,
          lang: s.lang || "Custom",
          lyrics: s.lyrics || "",
          karaoke_audio_url: s.karaoke_audio_url || "",
          source_url: s.source_url || ""
        }
      });
      if (!(data && data.ok)) {
        return showToast(`Approve failed: ${(data && data.error) || "Error"}`);
      }
      if (s.replacesId && String(s.replacesId).startsWith("builtin-")) {
        const dbHidden = getDbHiddenBuiltinIds();
        if (!dbHidden.has(s.replacesId)) {
          await sbClient.rpc("admin_save_song", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_song: {
              title: s.replacesId,
              lang: HIDDEN_BUILTIN_LANG,
              lyrics: `Replaced built-in song: ${s.replacesId} -> ${title}`,
              karaoke_audio_url: "",
              source_url: ""
            }
          });
        }
      } else if (s.replacesId && !String(s.replacesId).startsWith("local-") && !String(s.replacesId).startsWith("session-song-")) {
        await sbClient.rpc("admin_delete_song", {
          p_ward_id: activeWardId,
          p_admin_code: adminSession.code,
          p_song_id: s.replacesId
        });
      }
    }
    removeSessionSongByMatch(s.title, s.id);
    await syncActiveWardOnline(true);
    await loadPendingSongs();
    renderCurrentSongbook();
    renderAdminWardSongs();
    if (approve && realtimeChannel) {
      realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
    }
    showToast(approve ? `✅ Approved "${title}" — synced to all ward members!` : `Removed draft "${title}"`);
    return;
  }

  const { data } = await sbClient.rpc("admin_approve_song", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_song_id: s.id,
    p_approve: approve
  });
  if (data && data.ok) {
    // If approved song is a renamed edit of an existing APPROVED song (same lyrics), retire the older DB copy cleanly
    if (approve) {
      const approvedLKey = normalizeLyricsFingerprint(s.lyrics);
      const approvedTKey = String(title || "").trim().toLowerCase();
      const existingDb = ((wardPayload && wardPayload.ward_songs) || []).filter(
        (x) => x && x.lang !== HIDDEN_BUILTIN_LANG && x.id !== s.id
      );
      for (const oldRow of existingDb) {
        const oldLKey = normalizeLyricsFingerprint(oldRow.lyrics);
        const oldTKey = String(oldRow.title || "").trim().toLowerCase();
        if (
          (approvedTKey && oldTKey === approvedTKey) ||
          (approvedLKey.length >= 20 && oldLKey === approvedLKey)
        ) {
          await sbClient.rpc("admin_delete_song", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_song_id: oldRow.id
          });
        }
      }
    }
    removeSessionSongByMatch(title, s.id);
    await syncActiveWardOnline(true);
    await loadPendingSongs();
    renderCurrentSongbook();
    renderAdminWardSongs();
    if (approve && realtimeChannel) {
      realtimeChannel.send({ type: "broadcast", event: "songs_updated", payload: { ward_id: activeWardId } });
    }
    showToast(approve ? `✅ Approved "${title}" — synced to all ward members!` : `Rejected "${title}"`);
  } else {
    showToast(`Action failed: ${(data && data.error) || "Error"}`);
  }
}

// ---------- Coordinator Role Lock (🔒/🔓) & Unified Settings/Admin Hub (⚙️) ----------

let openSettingsAfterUnlock = false;

function toggleCoordinatorLock() {
  const isUnlocked = adminSession.unlocked && adminSession.wardId === activeWardId;
  if (isUnlocked) {
    lockCoordinatorMode(true);
    return;
  }
  openCoordinatorUnlockModal(false);
}

function lockCoordinatorMode(askConfirm = true) {
  if (askConfirm && !window.confirm("Lock Coordinator Mode and return to Parishioner view?")) {
    return;
  }
  clearCoordinatorSession(activeWardId);
  closeModal("admin-modal");
  applyUiPrefs();
  render();
  showToast("🔒 Coordinator Mode locked");
}

function openCoordinatorUnlockModal(openSettingsOnSuccess = false) {
  openSettingsAfterUnlock = !!openSettingsOnSuccess;
  document.getElementById("admin-gate-ward-name").textContent = CFG.WARDS[activeWardId].full;
  document.getElementById("admin-modal-title").textContent = `🔒 Unlock Coordinator • ${CFG.WARDS[activeWardId].short}`;
  document.getElementById("admin-login-gate").style.display = "block";
  document.getElementById("admin-portal-body").style.display = "none";
  document.getElementById("admin-login-error").textContent = "";
  document.getElementById("admin-modal").classList.add("open");
  setTimeout(() => document.getElementById("admin-code-input")?.focus(), 80);
}

function openAdminModal() {
  const isUnlocked = adminSession.unlocked && adminSession.wardId === activeWardId;
  if (isUnlocked) openSettingsModal();
  else openCoordinatorUnlockModal(true);
}

async function handleAdminVerify() {
  const code = document.getElementById("admin-code-input").value.trim();
  const errEl = document.getElementById("admin-login-error");
  if (!code) return (errEl.textContent = "Enter Coordinator PIN.");
  if (!initSupabaseClient()) return (errEl.textContent = "Unable to connect to Supabase.");

  const { data, error } = await sbClient.rpc("verify_ward_admin_code", {
    p_ward_id: activeWardId,
    p_admin_code: code
  });
  if (error || !data || !data.ok) {
    errEl.textContent = data && data.error === "RATE_LIMITED" ? "Rate limited. Wait 15 mins." : "Invalid Coordinator PIN for this ward.";
    return;
  }

  if (data.schema_version >= 8) {
    serverCapabilities.hasMigration008 = true;
  }
  updateServerClockOffset(data.server_now);
  // Persist signed HMAC admin_token on Post-008 (zero raw PIN on disk) or ward-scoped TTL PIN on Pre-008
  const credential = data.admin_token || code;
  saveCoordinatorSession(activeWardId, credential, data.role, !!data.admin_token, code);
  coordSaveState = { status: "idle", message: "", savedAtMs: 0, actionLabel: "", retryOp: null };
  document.getElementById("admin-code-input").value = "";
  applyUiPrefs();
  populateAdminControls();
  render();

  if (openSettingsAfterUnlock) {
    openSettingsAfterUnlock = false;
    document.getElementById("admin-modal-title").textContent = `⚙️ Settings & Admin • ${CFG.WARDS[activeWardId].short}`;
    document.getElementById("admin-login-gate").style.display = "none";
    document.getElementById("admin-portal-body").style.display = "block";
    showToast(`🔓 Coordinator unlocked (${CFG.WARDS[activeWardId].short})`);
  } else {
    closeModal("admin-modal");
    showToast(`🔓 Coordinator Mode unlocked — tap ⚙️ for Settings & Houses`);
  }
}

function switchAdminTab(tabName, btnEl) {
  document.querySelectorAll(".admin-tab").forEach((b) => b.classList.remove("active"));
  document.querySelectorAll(".admin-pane").forEach((p) => p.classList.remove("active"));
  if (btnEl) btnEl.classList.add("active");
  const pane = document.getElementById(`admin-pane-${tabName}`);
  if (pane) pane.classList.add("active");
  if (tabName === "houses") renderOptimizerList();
  if (tabName === "seasons") renderAdminSeasonsAndDays();
}

function populateAdminControls() {
  const days = getDays();
  const dayOpts = days.length
    ? days.map((d) => `<option value="${escapeHtml(d.label)}" data-id="${d.id}">${escapeHtml(d.label)}</option>`).join("")
    : `<option value="Day 1">Day 1</option>`;
  document.getElementById("imp-default-day").innerHTML = dayOpts;
  document.getElementById("opt-day-select").innerHTML = days.length
    ? days.map((d) => `<option value="${d.id}" ${d.id === activeDayId ? "selected" : ""}>${escapeHtml(d.label)}</option>`).join("")
    : `<option value="">No days yet — add a day in Years &amp; Days</option>`;

  const s = (wardPayload && wardPayload.ward_settings) || {};
  document.getElementById("adm-visit-mins").value = s.default_visit_mins || 20;
  const bufInput = document.getElementById("adm-buffer-mins");
  if (bufInput) bufInput.value = parseBufferMins(s.drive_buffer_mins, 6);
  document.getElementById("adm-coord-name").value = s.coordinator_name || "";
  document.getElementById("adm-coord-phone").value = s.coordinator_phone || "";
  document.getElementById("adm-banner").value = parsePinnedBanner(s.instructions_banner).text || "";

  renderOptimizerList();
  renderAdminSeasonsAndDays();
  loadPendingSongs();
  renderAdminWardSongs();
}

function renderAdminSeasonsAndDays() {
  const seasonsEl = document.getElementById("admin-seasons-list");
  const daysEl = document.getElementById("admin-days-list");
  const seasons = (wardPayload && wardPayload.seasons) || [];
  const days = getDays();

  if (seasonsEl) {
    seasonsEl.innerHTML = seasons.length
      ? seasons
          .map(
            (s) => `
        <div class="admin-item-row">
          <div class="admin-item-main">
            <div class="admin-item-name">${s.year} — ${escapeHtml(s.name)} ${s.is_active ? `<span class="role-badge start">ACTIVE</span>` : ""}</div>
          </div>
          <div class="admin-item-btns">
            ${!s.is_active ? `<button class="mini-btn mint" onclick="activateSeason(${s.year}, '${escapeJs(s.name)}')">✓ Activate</button>` : ""}
            <button class="mini-btn" onclick="renameSeason(${s.year}, '${escapeJs(s.name)}')">✏️ Edit</button>
            <button class="mini-btn gold" onclick="cloneYearToNext(${s.year})">📋 Copy → ${s.year + 1}</button>
            ${seasons.length > 1 ? `<button class="mini-btn danger" onclick="deleteSeason('${s.id}', ${s.year})">🗑️</button>` : ""}
          </div>
        </div>
      `
          )
          .join("")
      : `<p class="helper-text">No season years yet. Add a year above.</p>`;
  }

  if (daysEl) {
    daysEl.innerHTML = days.length
      ? days
          .map(
            (d) => `
        <div class="admin-item-row">
          <div class="admin-item-main">
            <div class="admin-item-name">${escapeHtml(d.label)}</div>
            <div class="admin-item-sub">${d.carol_date || "No date"} • Start ${minutesToTimeStr(timeStrToMinutes(d.start_time))} • ${d.avg_visit_mins || 20}m/house • ${parseBufferMins(d.drive_buffer_mins, 6)}m buffer</div>
          </div>
          <div class="admin-item-btns">
            <button class="mini-btn" onclick="editCarolDay('${d.id}')">✏️ Edit</button>
            <button class="mini-btn danger" onclick="deleteCarolDay('${d.id}', '${escapeJs(d.label)}')">🗑️</button>
          </div>
        </div>
      `
          )
          .join("")
      : `<p class="helper-text">No carol days yet. Tap + Add Day above.</p>`;
  }
}

async function activateSeason(year, name) {
  const { data } = await sbClient.rpc("admin_upsert_season", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_year: year,
    p_name: name,
    p_activate: true
  });
  if (data && data.ok) {
    activeDayId = null;
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Switched active season to ${year}`);
  }
}

async function renameSeason(year, currentName) {
  const nextName = window.prompt(`Rename ${year} season:`, currentName);
  if (!nextName || !nextName.trim()) return;
  const { data } = await sbClient.rpc("admin_upsert_season", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_year: year,
    p_name: nextName.trim(),
    p_activate: false
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast("Season updated!");
  }
}

async function deleteSeason(seasonId, year) {
  if (!window.confirm(`Delete season ${year} and all its days & houses? This cannot be undone.`)) return;
  const { data } = await sbClient.rpc("admin_delete_season", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_season_id: seasonId
  });
  if (data && data.ok) {
    activeDayId = null;
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Deleted season ${year}`);
  } else {
    showToast(`Delete failed: ${data ? data.error : "Run migration 006 in Supabase"}`);
  }
}

async function cloneYearToNext(fromYr) {
  const toYr = fromYr + 1;
  if (!window.confirm(`Copy all houses & days from ${fromYr} into ${toYr} and activate ${toYr}?`)) return;
  const { data } = await sbClient.rpc("admin_clone_previous_season", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_from_year: fromYr,
    p_to_year: toYr
  });
  if (data && data.ok) {
    activeDayId = null;
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Copied ${data.copied_houses} families into ${toYr}!`);
  } else {
    showToast(`Copy failed: ${data ? data.error : "Error"}`);
  }
}

async function editCarolDay(dayId) {
  const d = getDays().find((x) => x.id === dayId);
  if (!d) return;
  const label = window.prompt("Day Label:", d.label);
  if (!label) return;
  const carolDate = window.prompt("Carol Date (YYYY-MM-DD, optional):", d.carol_date || "") || null;
  const startTime = window.prompt("Start Time (HH:MM 24h, e.g. 14:00):", d.start_time || "14:00") || "14:00";
  const avgMins = parseInt(window.prompt("Minutes per House:", String(d.avg_visit_mins || 20)), 10) || 20;
  const bufPrompt = window.prompt("Group Buffer Minutes (get-down/get-in between houses, 0 = off):", String(parseBufferMins(d.drive_buffer_mins, 6)));
  if (bufPrompt === null) return;
  const bufMins = parseBufferMins(bufPrompt, parseBufferMins(d.drive_buffer_mins, 6));

  const { data } = await sbClient.rpc("admin_upsert_carol_day", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_season_id: d.season_id,
    p_day_id: d.id,
    p_day_number: d.day_number,
    p_label: label.trim(),
    p_carol_date: carolDate,
    p_start_time: startTime.trim(),
    p_avg_visit_mins: avgMins,
    p_drive_buffer_mins: bufMins
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Updated ${label}`);
  }
}

async function deleteCarolDay(dayId, label) {
  if (!window.confirm(`Delete "${label}" and all its houses?`)) return;
  const { data } = await sbClient.rpc("admin_delete_carol_day", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_day_id: dayId
  });
  if (data && data.ok) {
    activeDayId = null;
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Deleted ${label}`);
  } else {
    showToast(`Delete failed: ${data ? data.error : "Run migration 006 in Supabase"}`);
  }
}

async function promptAddNewDay() {
  const days = getDays();
  const nextNum = days.length + 1;
  const label = window.prompt(`Label for Day ${nextNum}:`, `Day ${nextNum}`);
  if (!label) return;
  const dateStr = window.prompt("Carol Date (YYYY-MM-DD, optional):", "") || null;
  const startTime = window.prompt("Start Time (HH:MM 24h):", "14:00") || "14:00";

  if (!wardPayload || !wardPayload.active_season) return showToast("Create an active season first");
  const { data } = await sbClient.rpc("admin_upsert_carol_day", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_season_id: wardPayload.active_season.id,
    p_day_id: null,
    p_day_number: nextNum,
    p_label: label,
    p_carol_date: dateStr,
    p_start_time: startTime,
    p_avg_visit_mins: (wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.default_visit_mins) || 20,
    p_drive_buffer_mins: parseBufferMins(wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.drive_buffer_mins, 6)
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Added ${label}`);
  }
}

function previewBulkImport() {
  const raw = document.getElementById("imp-textarea").value;
  const defaultDay = document.getElementById("imp-default-day").value || "Day 1";
  const replaceDay = document.getElementById("imp-replace-day").checked;
  const parsed = window.CarolOptimizer.parseBulkDelimited(raw, defaultDay);

  // Deduplicate within paste AND against existing houses (unless those days are being replaced)
  const existingDays = getDays();
  const replacedDayIds = replaceDay
    ? existingDays
        .filter((d) =>
          parsed.rows.some((r) => d.label.toLowerCase().startsWith(r.day_label.toLowerCase()))
        )
        .map((d) => d.id)
    : [];

  const seenFam = new Set();
  const seenAddr = new Set();
  const uniqueRows = [];
  let skippedDupes = 0;

  for (const r of parsed.rows) {
    const fKey = normalizeDupKey(r.family_name);
    const aKey = normalizeDupKey(r.address);
    const inPasteDup = (fKey && seenFam.has(fKey)) || (aKey && seenAddr.has(aKey));
    const inDbDup = findDuplicateHouse(r.family_name, r.address, null, replacedDayIds);
    if (inPasteDup || inDbDup) {
      skippedDupes++;
      continue;
    }
    if (fKey) seenFam.add(fKey);
    if (aKey) seenAddr.add(aKey);
    uniqueRows.push(r);
  }

  parsedImportRows = uniqueRows;
  const wrap = document.getElementById("imp-preview-wrap");
  const status = document.getElementById("imp-status");
  const saveBtn = document.getElementById("btn-geocode-save-import");

  if (!parsedImportRows.length) {
    wrap.style.display = "none";
    saveBtn.disabled = true;
    status.textContent = skippedDupes
      ? `All ${skippedDupes} row(s) were duplicates of existing families/addresses. Check "Replace existing houses" if re-importing.`
      : "No valid rows found. Tap ? Sample Format for help.";
    return;
  }

  status.textContent =
    `Detected "${parsed.delimiter === "\t" ? "TAB" : parsed.delimiter}" • ${parsedImportRows.length} unique families ready` +
    (skippedDupes ? ` (skipped ${skippedDupes} duplicate family/address)` : "") +
    ".";
  saveBtn.disabled = false;
  wrap.style.display = "block";
  wrap.innerHTML = `
    <table class="preview-table">
      <thead><tr><th>Day</th><th>Family</th><th>Address</th><th>Role</th><th>Notes</th><th></th></tr></thead>
      <tbody>
        ${parsedImportRows
          .map(
            (r, i) => `
          <tr>
            <td><input value="${escapeHtml(r.day_label)}" onchange="parsedImportRows[${i}].day_label=this.value" style="min-width:74px;" /></td>
            <td><input value="${escapeHtml(r.family_name)}" onchange="parsedImportRows[${i}].family_name=this.value" style="min-width:120px;" /></td>
            <td><input value="${escapeHtml(r.address)}" onchange="parsedImportRows[${i}].address=this.value" style="min-width:170px;" /></td>
            <td>
              <select onchange="parsedImportRows[${i}].stop_role=this.value||null">
                <option value="" ${!r.stop_role ? "selected" : ""}>—</option>
                <option value="START" ${r.stop_role === "START" ? "selected" : ""}>START</option>
                <option value="END" ${r.stop_role === "END" ? "selected" : ""}>END</option>
              </select>
            </td>
            <td><input value="${escapeHtml(r.notes)}" onchange="parsedImportRows[${i}].notes=this.value" style="min-width:110px;" /></td>
            <td><button class="mini-btn danger" onclick="removeImportPreviewRow(${i})" title="Remove row">✕</button></td>
          </tr>
        `
          )
          .join("")}
      </tbody>
    </table>
  `;
}

function removeImportPreviewRow(idx) {
  parsedImportRows.splice(idx, 1);
  if (!parsedImportRows.length) {
    document.getElementById("imp-preview-wrap").style.display = "none";
    document.getElementById("btn-geocode-save-import").disabled = true;
    document.getElementById("imp-status").textContent = "All rows removed.";
    return;
  }
  const wrap = document.getElementById("imp-preview-wrap");
  document.getElementById("imp-status").textContent = `${parsedImportRows.length} families ready to save.`;
  wrap.querySelectorAll("tbody tr")[idx]?.remove();
}

async function geocodeAndSaveImport() {
  if (!parsedImportRows.length || !wardPayload || !wardPayload.active_season) return;
  const status = document.getElementById("imp-status");
  const btn = document.getElementById("btn-geocode-save-import");
  const replaceDay = document.getElementById("imp-replace-day").checked;
  btn.disabled = true;

  // Group rows by day_label
  const byDay = {};
  for (let i = 0; i < parsedImportRows.length; i++) {
    const r = parsedImportRows[i];
    status.textContent = `Geocoding ${i + 1} / ${parsedImportRows.length}: ${r.family_name}...`;
    if (r.lat === null || r.lng === null) {
      const c = await window.CarolOptimizer.geocodeAddress(r.address);
      if (c) {
        r.lat = c.lat;
        r.lng = c.lng;
      }
      await new Promise((res) => setTimeout(res, 1050)); // polite Nominatim throttle
    }
    if (!byDay[r.day_label]) byDay[r.day_label] = [];
    byDay[r.day_label].push(r);
  }

  // Ensure each day exists in carol_days and save houses
  let existingDays = getDays();
  for (const [dayLabel, rows] of Object.entries(byDay)) {
    let dayObj = existingDays.find((d) => d.label.toLowerCase().startsWith(dayLabel.toLowerCase()));
    if (!dayObj) {
      const dayNum = parseInt((dayLabel.match(/\d+/) || [existingDays.length + 1])[0], 10);
      const { data: dRes } = await sbClient.rpc("admin_upsert_carol_day", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_season_id: wardPayload.active_season.id,
        p_day_id: null,
        p_day_number: dayNum,
        p_label: dayLabel,
        p_carol_date: null,
        p_start_time: "14:00",
        p_avg_visit_mins: (wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.default_visit_mins) || 20,
        p_drive_buffer_mins: parseBufferMins(wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.drive_buffer_mins, 6)
      });
      dayObj = { id: dRes.day_id, label: dayLabel };
      existingDays.push(dayObj);
    }

    const withLegs = window.CarolOptimizer.recomputeLegEstimates(rows);
    await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: dayObj.id,
      p_houses: withLegs,
      p_replace_day: replaceDay
    });
  }

  await syncActiveWardOnline(true);
  btn.disabled = false;
  status.textContent = `✓ Saved ${parsedImportRows.length} families across ${Object.keys(byDay).length} carol day(s)!`;
  showToast("Bulk import & geocoding complete!");
}

function renderOptimizerList() {
  const dayId = document.getElementById("opt-day-select").value;
  optimizerDraft = getDayHouses(dayId).map((h) => ({ ...h }));
  drawOptimizerDraft();
  backfillSelectedDayIntoImporter(false);
}

function backfillSelectedDayIntoImporter(showNotice = false, useImporterDropdown = false) {
  const defaultDaySel = document.getElementById("imp-default-day");
  const optDaySel = document.getElementById("opt-day-select");
  const ta = document.getElementById("imp-textarea");
  const replaceCb = document.getElementById("imp-replace-day");
  if (!ta) return;

  let dayId = "";
  if (useImporterDropdown && defaultDaySel && defaultDaySel.selectedOptions && defaultDaySel.selectedOptions[0]) {
    dayId = defaultDaySel.selectedOptions[0].dataset.id || "";
    if (!dayId) {
      const byLabel = getDays().find((d) => d.label === defaultDaySel.value);
      if (byLabel) dayId = byLabel.id;
    }
  } else {
    dayId = (optDaySel && optDaySel.value) || activeDayId || "";
  }
  if (!dayId) return;

  const dayObj = getDays().find((d) => d.id === dayId);
  const dayShort = dayObj ? `Day ${dayObj.day_number || 1}` : "Day 1";
  const houses = getDayHouses(dayId);

  if (defaultDaySel && dayObj && !useImporterDropdown) {
    defaultDaySel.value = dayObj.label;
  }

  if (!houses.length) {
    ta.value = "";
    if (replaceCb) replaceCb.checked = false;
    document.getElementById("imp-status").textContent = `No houses yet in ${dayObj ? dayObj.label : dayShort}.`;
    if (showNotice) showToast(`No houses yet in ${dayObj ? dayObj.label : dayShort}`);
    return;
  }

  const header = "Family Name | Full Address | Carol Day | Stop Role | Phone / Notes";
  const lines = houses.map((h) => {
    const extra = [h.phone, h.notes].filter(Boolean).join(" • ");
    return `${h.family_name} | ${h.address} | ${dayShort} | ${h.stop_role || ""} | ${extra}`;
  });
  ta.value = [header, ...lines].join("\n");
  if (replaceCb) replaceCb.checked = true;
  document.getElementById("imp-preview-wrap").style.display = "none";
  document.getElementById("btn-geocode-save-import").disabled = true;
  document.getElementById("imp-status").textContent = `Loaded ${houses.length} houses from ${dayObj ? dayObj.label : dayShort} for bulk edit.`;
  if (showNotice) showToast(`Loaded ${houses.length} houses from ${dayObj ? dayObj.label : dayShort}`);
}

function clearBulkImporter() {
  const ta = document.getElementById("imp-textarea");
  const replaceCb = document.getElementById("imp-replace-day");
  if (ta) ta.value = "";
  if (replaceCb) replaceCb.checked = false;
  document.getElementById("imp-preview-wrap").style.display = "none";
  document.getElementById("btn-geocode-save-import").disabled = true;
  document.getElementById("imp-status").textContent = "Cleared — paste a new list from Excel, Sheets, or WhatsApp.";
}

function drawOptimizerDraft() {
  const el = document.getElementById("opt-list");
  if (!optimizerDraft.length) {
    el.innerHTML = `<p class="helper-text">No houses in this day yet. Paste a list below to import!</p>`;
    return;
  }
  el.innerHTML = optimizerDraft
    .map(
      (h, i) => `
      <div class="admin-item-row">
        <div class="admin-item-main">
          <div class="admin-item-name">#${i + 1} ${escapeHtml(h.family_name)} ${h.stop_role ? `<span class="role-badge ${h.stop_role === "START" ? "start" : "end"}">${h.stop_role}</span>` : ""}</div>
          <div class="admin-item-sub">${escapeHtml(h.address)}</div>
        </div>
        <div class="admin-item-btns">
          <button class="mini-btn" onclick="openEditHouseModal('${h.id}')" title="Edit">✏️</button>
          <button class="mini-btn" onclick="moveOptDraft(${i}, -1)" ${i === 0 ? "disabled" : ""} title="Move Up">▲</button>
          <button class="mini-btn" onclick="moveOptDraft(${i}, 1)" ${i === optimizerDraft.length - 1 ? "disabled" : ""} title="Move Down">▼</button>
          <button class="mini-btn danger" onclick="deleteSingleHouse('${h.id}', '${escapeJs(h.family_name)}')" title="Delete">🗑️</button>
        </div>
      </div>
    `
    )
    .join("");
}

function openEditHouseModal(houseId) {
  const h = (wardPayload && wardPayload.ward_houses || []).find((x) => x.id === houseId);
  if (!h) return;
  document.getElementById("edit-house-id").value = h.id;
  document.getElementById("edit-house-family").value = h.family_name || "";
  document.getElementById("edit-house-address").value = h.address || "";
  const daySel = document.getElementById("edit-house-day");
  if (daySel) {
    daySel.innerHTML = getDays()
      .map((d) => `<option value="${d.id}" ${d.id === h.carol_day_id ? "selected" : ""}>${escapeHtml(d.label)}</option>`)
      .join("");
  }
  document.getElementById("edit-house-role").value = h.stop_role || "";
  document.getElementById("edit-house-mins").value = h.visit_mins || 20;
  document.getElementById("edit-house-phone").value = h.phone || "";
  document.getElementById("edit-house-notes").value = h.notes || "";
  document.getElementById("edit-house-modal").classList.add("open");
}

async function saveEditedHouse() {
  const id = document.getElementById("edit-house-id").value;
  const family_name = document.getElementById("edit-house-family").value.trim();
  const address = document.getElementById("edit-house-address").value.trim();
  const newDayId = document.getElementById("edit-house-day")?.value || "";
  const stop_role = document.getElementById("edit-house-role").value || null;
  const visit_mins = Math.max(5, parseInt(document.getElementById("edit-house-mins").value, 10) || 20);
  const phone = document.getElementById("edit-house-phone").value.trim();
  const notes = document.getElementById("edit-house-notes").value.trim();

  if (!family_name || !address) return showToast("Family name & address required");

  const dup = findDuplicateHouse(family_name, address, id);
  if (dup) {
    return showToast(`Duplicate ${dup.field}: already used by ${dup.existing.family_name}`);
  }

  const existing = (wardPayload.ward_houses || []).find((x) => x.id === id);
  let lat = existing ? existing.lat : null;
  let lng = existing ? existing.lng : null;
  if (existing && (existing.address !== address || typeof lat !== "number" || typeof lng !== "number")) {
    const c = await window.CarolOptimizer.geocodeAddress(address);
    if (c) {
      lat = c.lat;
      lng = c.lng;
    }
  }

  // If Admin moved this house to a different Carol Day, move it cleanly & place at best route spot on the new day
  if (existing && newDayId && newDayId !== existing.carol_day_id && wardPayload.active_season) {
    const oldDayHouses = window.CarolOptimizer.recomputeLegEstimates(
      getDayHouses(existing.carol_day_id).filter((h) => h.id !== id)
    );
    const targetDayHouses = getDayHouses(newDayId).map((h) => ({ ...h }));
    const movedHouse = {
      ...existing,
      carol_day_id: newDayId,
      family_name,
      address,
      stop_role,
      visit_mins,
      phone,
      notes,
      lat,
      lng,
      visited: false,
      checked_in_at: null
    };

    const coords = typeof lat === "number" && typeof lng === "number" ? { lat, lng } : null;
    const { insertIdx } = window.CarolOptimizer.findBestInsertionSlot(targetDayHouses, coords);
    targetDayHouses.splice(insertIdx, 0, movedHouse);
    const updatedTarget = window.CarolOptimizer.recomputeLegEstimates(targetDayHouses);

    const { data: d1 } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: existing.carol_day_id,
      p_houses: oldDayHouses,
      p_replace_day: true
    });
    const { data: d2 } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: newDayId,
      p_houses: updatedTarget,
      p_replace_day: true
    });

    if (d1 && d1.ok && d2 && d2.ok) {
      closeModal("edit-house-modal");
      await syncActiveWardOnline(true);
      broadcastPiiFreeEtaShift(newDayId, 0, new Date().toISOString());
      populateAdminControls();
      const targetLabel = (getDays().find((d) => d.id === newDayId) || {}).label || "new day";
      showToast(`Moved ${family_name} to ${targetLabel} (Stop #${insertIdx + 1})!`);
      return;
    }
    return showToast("Could not move house to the selected day.");
  }

  const { data, error } = await sbClient.rpc("admin_upsert_single_house", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_house: { id, family_name, address, stop_role, visit_mins, phone, notes, lat, lng }
  });

  if (!error && data && data.ok) {
    closeModal("edit-house-modal");
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Saved ${family_name}`);
    return;
  }

  // Automatic fallback using already-deployed admin_bulk_save_houses (replace day)
  if (existing && wardPayload.active_season) {
    const updatedDayHouses = getDayHouses(existing.carol_day_id).map((h) =>
      h.id === id ? { ...h, family_name, address, stop_role, visit_mins, phone, notes, lat, lng } : h
    );
    const { data: fbData, error: fbErr } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: existing.carol_day_id,
      p_houses: updatedDayHouses,
      p_replace_day: true
    });
    if (!fbErr && fbData && fbData.ok) {
      closeModal("edit-house-modal");
      await syncActiveWardOnline(true);
      populateAdminControls();
      showToast(`Saved ${family_name}`);
      return;
    }
  }

  showToast(`Save failed: ${(data && data.error) || (error && error.message) || "Error"}`);
}

async function deleteSingleHouse(houseId, familyName) {
  if (!window.confirm(`Delete "${familyName}" from this carol day?`)) return;
  const existing = (wardPayload.ward_houses || []).find((x) => x.id === houseId);

  const { data, error } = await sbClient.rpc("admin_delete_house", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_house_id: houseId
  });

  if (!error && data && data.ok) {
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Deleted ${familyName}`);
    return;
  }

  // Automatic fallback using already-deployed admin_bulk_save_houses (replace day)
  if (existing && wardPayload.active_season) {
    const remaining = window.CarolOptimizer.recomputeLegEstimates(
      getDayHouses(existing.carol_day_id).filter((h) => h.id !== houseId)
    );
    const { data: fbData, error: fbErr } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: existing.carol_day_id,
      p_houses: remaining,
      p_replace_day: true
    });
    if (!fbErr && fbData && fbData.ok) {
      await syncActiveWardOnline(true);
      populateAdminControls();
      showToast(`Deleted ${familyName}`);
      return;
    }
  }

  showToast(`Delete failed: ${(data && data.error) || (error && error.message) || "Error"}`);
}

async function clearAllHousesInSelectedDay() {
  const dayId = document.getElementById("opt-day-select")?.value || activeDayId;
  if (!dayId || !wardPayload || !wardPayload.active_season) {
    return showToast("Select a carol day first");
  }
  const dayObj = getDays().find((d) => d.id === dayId);
  const dayLabel = dayObj ? dayObj.label : "selected day";
  const houses = getDayHouses(dayId);
  if (!houses.length) {
    return showToast(`No houses to clear in ${dayLabel}`);
  }
  if (!window.confirm(`Delete ALL ${houses.length} house(s) in "${dayLabel}"? This cannot be undone.`)) {
    return;
  }

  const { data, error } = await sbClient.rpc("admin_bulk_save_houses", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_season_id: wardPayload.active_season.id,
    p_carol_day_id: dayId,
    p_houses: [],
    p_replace_day: true
  });

  if (!error && data && data.ok) {
    await syncLiveStateSmart({ silent: true, forceFull: true });
    broadcastPiiFreeEtaShift(dayId, 0, new Date().toISOString(), { live_status: "moving", structure_changed: true });
    populateAdminControls();
    showToast(`🗑️ Cleared all ${houses.length} house(s) from ${dayLabel}`);
  } else {
    showToast(`Clear failed: ${(data && data.error) || (error && error.message) || "Error"}`);
  }
}

function moveOptDraft(idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= optimizerDraft.length) return;
  [optimizerDraft[idx], optimizerDraft[target]] = [optimizerDraft[target], optimizerDraft[idx]];
  optimizerDraft = window.CarolOptimizer.recomputeLegEstimates(optimizerDraft);
  drawOptimizerDraft();
}

let optimizerHadGeocodeUpdates = false;

async function runConstrainedOptimizer() {
  optimizerHadGeocodeUpdates = false;
  // Auto-geocode any house missing lat/lng (e.g., previously added unplanned stops) before 2-Opt
  const missing = optimizerDraft.filter((h) => typeof h.lat !== "number" || typeof h.lng !== "number" || Number.isNaN(h.lat) || Number.isNaN(h.lng));
  if (missing.length > 0) {
    showToast(`Locating ${missing.length} address(es) before sorting...`);
    for (const h of missing) {
      const c = await window.CarolOptimizer.geocodeAddress(h.address);
      if (c) {
        h.lat = c.lat;
        h.lng = c.lng;
        optimizerHadGeocodeUpdates = true;
      }
    }
  }
  optimizerDraft = window.CarolOptimizer.optimizeDayHouses(optimizerDraft);
  await window.CarolOptimizer.refreshRouteLegsWithTraffic(optimizerDraft, "afternoon");
  drawOptimizerDraft();
  showToast("Optimized with Afternoon Traffic! Tap Save Order.");
}

async function saveOptimizedOrder() {
  const dayId = document.getElementById("opt-day-select").value;
  if (!dayId || !optimizerDraft.length) return;

  // If any missing coordinates were resolved, persist full rows (including lat/lng) via admin_bulk_save_houses
  if (optimizerHadGeocodeUpdates && wardPayload && wardPayload.active_season) {
    const { data } = await sbClient.rpc("admin_bulk_save_houses", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_season_id: wardPayload.active_season.id,
      p_carol_day_id: dayId,
      p_houses: optimizerDraft,
      p_replace_day: true
    });
    if (data && data.ok) {
      optimizerHadGeocodeUpdates = false;
      await syncActiveWardOnline(true);
      broadcastPiiFreeEtaShift(dayId, 0, new Date().toISOString());
      populateAdminControls();
      showToast("Saved optimized route & map coordinates!");
    }
    return;
  }

  const { data } = await sbClient.rpc("admin_save_house_order", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_carol_day_id: dayId,
    p_ordered_houses: optimizerDraft
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    broadcastPiiFreeEtaShift(dayId, 0, new Date().toISOString());
    showToast("Saved locked route sequence!");
  }
}

async function moveHouseInActiveDay(index, delta) {
  if (!isCoordinatorActive() || !sbClient) return;
  const houses = getDayHouses(activeDayId);
  const target = index + delta;
  if (target < 0 || target >= houses.length) return;
  if (houses[target].stop_role === "START" || houses[target].stop_role === "END") return;

  // Red Team D4: Never reorder into the active stop slot while Santa is dancing at that home
  const activeDay = getDays().find((d) => d.id === activeDayId);
  const liveState = resolveDayLiveState(activeDay, houses, wardPayload && wardPayload.ward_settings);
  if (liveState.status === "at_home" && liveState.stopId) {
    if (houses[index].id === liveState.stopId || houses[target].id === liveState.stopId) {
      showToast("Finish or undo the current 'At Home' stop before reordering it");
      return;
    }
  }

  [houses[index], houses[target]] = [houses[target], houses[index]];
  const updated = window.CarolOptimizer.recomputeLegEstimates(houses);
  await enqueueWrite(async () => {
    const { data, error } = await callRpcWithRetry("admin_save_house_order", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_carol_day_id: activeDayId,
      p_ordered_houses: updated
    });
    if (error || !data || !data.ok) {
      if (data && data.error === "INVALID_ADMIN_CODE") {
        handleCoordinatorAuthFailure();
        return;
      }
      showToast("⚠️ Could not save new house order — check connection");
      return;
    }
    await syncLiveStateSmart({ silent: true, forceFull: true });
    broadcastPiiFreeEtaShift(activeDayId, 0, new Date().toISOString(), { structure_changed: true });
    showToast("Updated stop order across all devices");
  });
}

// ---------- Seasons, Settings & Security RPCs ----------

async function createNewSeason() {
  const yr = parseInt(document.getElementById("adm-new-year").value, 10);
  if (!yr) return;
  const { data } = await sbClient.rpc("admin_upsert_season", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_year: yr,
    p_name: `Christmas Carol ${yr}`,
    p_activate: true
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Activated ${yr} season!`);
  }
}

async function clonePreviousYear() {
  const fromYr = wardPayload && wardPayload.active_season ? wardPayload.active_season.year : 2026;
  const toYr = parseInt(document.getElementById("adm-new-year").value, 10) || fromYr + 1;
  if (toYr === fromYr) return showToast("Pick a different target year (e.g., 2027)");

  const { data } = await sbClient.rpc("admin_clone_previous_season", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_from_year: fromYr,
    p_to_year: toYr
  });
  if (data && data.ok) {
    await syncActiveWardOnline(true);
    populateAdminControls();
    showToast(`Cloned ${data.copied_houses} families into ${toYr}!`);
  } else {
    showToast(`Clone failed: ${data ? data.error : "Error"}`);
  }
}

async function saveAdminWardSettings() {
  if (!isCoordinatorActive() || !sbClient) return;
  const prev = (wardPayload && wardPayload.ward_settings) || {};
  const newVisitMins = Math.max(1, parseInt(document.getElementById("adm-visit-mins").value, 10) || 20);
  const oldVisitMins = Number(prev.default_visit_mins) || 20;
  const bufEl = document.getElementById("adm-buffer-mins");
  const newBufferMins = parseBufferMins(bufEl ? bufEl.value : prev.drive_buffer_mins, 6);
  const oldBufferMins = parseBufferMins(prev.drive_buffer_mins, 6);

  await enqueueWrite(async () => {
    const { data, error } = await callRpcWithRetry("admin_save_ward_settings", {
      p_ward_id: activeWardId,
      p_admin_code: adminSession.code,
      p_settings: buildSafeWardSettingsPayload({
        default_visit_mins: newVisitMins,
        drive_buffer_mins: newBufferMins,
        coordinator_name: document.getElementById("adm-coord-name").value.trim(),
        coordinator_phone: document.getElementById("adm-coord-phone").value.trim(),
        instructions_banner: document.getElementById("adm-banner").value.trim()
      })
    });

    if (!error && data && data.ok) {
      // Sync new Mins / House & Group Buffer across all active season days so ETAs match immediately
      if ((newVisitMins !== oldVisitMins || newBufferMins !== oldBufferMins) && wardPayload && wardPayload.active_season) {
        const days = getDays();
        for (const d of days) {
          await callRpcWithRetry("admin_upsert_carol_day", {
            p_ward_id: activeWardId,
            p_admin_code: adminSession.code,
            p_season_id: d.season_id,
            p_day_id: d.id,
            p_day_number: d.day_number,
            p_label: d.label,
            p_carol_date: d.carol_date || null,
            p_start_time: d.start_time || "14:00",
            p_avg_visit_mins: newVisitMins,
            p_drive_buffer_mins: newBufferMins
          });

          if (newVisitMins !== oldVisitMins) {
            const dayHouses = getDayHouses(d.id);
            if (dayHouses.length > 0) {
              const updatedHouses = dayHouses.map((h) => ({
                ...h,
                visit_mins: h.stop_role === "END" ? h.visit_mins : newVisitMins
              }));
              await callRpcWithRetry("admin_save_house_order", {
                p_ward_id: activeWardId,
                p_admin_code: adminSession.code,
                p_carol_day_id: d.id,
                p_ordered_houses: updatedHouses
              });
            }
          }
        }
        broadcastPiiFreeEtaShift(activeDayId, 0, new Date().toISOString(), { structure_changed: true });
      }

      await syncLiveStateSmart({ silent: true, forceFull: true });
      populateAdminControls();
      showToast(`Ward info saved (${newVisitMins}m/house • ${newBufferMins}m buffer synced)!`);
    } else {
      showToast(`Could not save ward info: ${(data && data.error) || (error && error.message) || "Check signal"}`);
    }
  });
}

// ---------- Live Message Broadcast Popup & Auto-Expiring Pinned Banner ----------

let broadcastExpiryMins = 30;
let pinnedBannerExpiryTimer = null;

function parsePinnedBanner(raw) {
  const str = String(raw || "").trim();
  if (!str) return { text: "", expiresAtMs: null, expired: false };
  const m = str.match(/\s*\[\[exp:(\d{10,16})\]\]\s*$/);
  if (!m) return { text: str, expiresAtMs: null, expired: false };
  const text = str.slice(0, m.index).trim();
  const expiresAtMs = Number(m[1]);
  if (Number.isFinite(expiresAtMs) && Date.now() >= expiresAtMs) {
    return { text: "", expiresAtMs: null, expired: true };
  }
  return { text, expiresAtMs: Number.isFinite(expiresAtMs) ? expiresAtMs : null, expired: false };
}

function encodePinnedBanner(text, expiresAtMs) {
  const clean = String(text || "").replace(/\s*\[\[exp:\d{10,16}\]\]\s*$/g, "").trim();
  if (!clean) return "";
  if (expiresAtMs && Number.isFinite(Number(expiresAtMs))) {
    return `${clean} [[exp:${Math.round(Number(expiresAtMs))}]]`;
  }
  return clean;
}

function schedulePinnedBannerExpiry(expiresAtMs) {
  if (pinnedBannerExpiryTimer) {
    clearTimeout(pinnedBannerExpiryTimer);
    pinnedBannerExpiryTimer = null;
  }
  if (!expiresAtMs) return;
  const delayMs = Math.max(1000, expiresAtMs - Date.now() + 250);
  // Refresh countdown chip every minute or immediately on expiration
  const stepMs = Math.min(delayMs, 60000);
  pinnedBannerExpiryTimer = setTimeout(() => {
    render();
  }, stepMs);
}

function setBroadcastExpiryMins(mins) {
  broadcastExpiryMins = Math.max(0, Number(mins) || 0);
  document.querySelectorAll("#broadcast-expiry-wrap [data-exp-mins]").forEach((btn) => {
    btn.classList.toggle("active", Number(btn.getAttribute("data-exp-mins")) === broadcastExpiryMins);
  });
}

function toggleBroadcastExpiryRow() {
  const checked = Boolean(document.getElementById("broadcast-pin-banner")?.checked);
  const wrap = document.getElementById("broadcast-expiry-wrap");
  if (wrap) wrap.style.display = checked ? "block" : "none";
}

function openBroadcastModal() {
  if (!adminSession.unlocked || adminSession.wardId !== activeWardId) {
    showToast("🔐 Unlock Ward Admin first to broadcast announcements");
    openAdminModal();
    return;
  }
  document.getElementById("broadcast-text-input").value = "";
  document.getElementById("broadcast-pin-banner").checked = true;
  setBroadcastExpiryMins(broadcastExpiryMins);
  toggleBroadcastExpiryRow();

  const curBanner = parsePinnedBanner(wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.instructions_banner);
  const curBox = document.getElementById("broadcast-current-pinned-box");
  const curTxt = document.getElementById("broadcast-current-pinned-text");
  if (curBox && curTxt) {
    if (curBanner.text) {
      curTxt.textContent = `📌 Active: ${curBanner.text}`;
      curBox.style.display = "flex";
    } else {
      curBox.style.display = "none";
    }
  }
  document.getElementById("broadcast-modal").classList.add("open");
}

async function clearPinnedBroadcast(fromModal = false) {
  if (!isCoordinatorActive()) {
    return showToast("🔐 Unlock Coordinator mode to clear pinned banner");
  }
  await enqueueWrite(async () => {
    if (sbClient && wardPayload) {
      const { data, error } = await callRpcWithRetry("admin_save_ward_settings", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_settings: buildSafeWardSettingsPayload({ instructions_banner: "" })
      });
      if (error || !data || !data.ok) {
        showToast("⚠️ Could not clear pinned announcement — check connection");
        return;
      }
    }
    if (wardPayload) {
      if (!wardPayload.ward_settings) wardPayload.ward_settings = {};
      wardPayload.ward_settings.instructions_banner = "";
      localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
    }
    const admBanner = document.getElementById("adm-banner");
    if (admBanner) admBanner.value = "";

    if (realtimeChannel && realtimeState === "SUBSCRIBED") {
      realtimeChannel.send({
        type: "broadcast",
        event: "broadcast_alert",
        payload: { sender_id: CLIENT_INSTANCE_ID, ward_id: activeWardId, clear_banner: true }
      });
    }
    const curBox = document.getElementById("broadcast-current-pinned-box");
    if (curBox) curBox.style.display = "none";
    render();
    if (fromModal) closeModal("broadcast-modal");
    showToast("Pinned announcement cleared across all devices!");
  });
}

function setBroadcastPreset(text) {
  document.getElementById("broadcast-text-input").value = text;
}

function showLiveBroadcastPopup(message, sentAtIso) {
  document.getElementById("live-broadcast-text").textContent = message;
  const dt = sentAtIso ? new Date(sentAtIso) : new Date();
  document.getElementById("live-broadcast-time").textContent =
    `${CFG.WARDS[activeWardId].full} • ${minutesToTimeStr(dt.getHours() * 60 + dt.getMinutes())}`;
  document.getElementById("live-broadcast-popup").classList.add("open");
  playSoftChime();
}

async function sendBroadcastMessage() {
  if (!isCoordinatorActive()) {
    return showToast("🔐 Unlock Coordinator mode to send broadcasts");
  }
  const message = document.getElementById("broadcast-text-input").value.trim();
  const pinBanner = document.getElementById("broadcast-pin-banner").checked;
  if (!message) return showToast("Type a message first");

  const sentAt = new Date().toISOString();
  const expiresAtMs = pinBanner && broadcastExpiryMins > 0 ? Date.now() + broadcastExpiryMins * 60000 : null;
  const encodedBanner = encodePinnedBanner(message, expiresAtMs);

  await enqueueWrite(async () => {
    if (pinBanner && wardPayload && sbClient) {
      const { data, error } = await callRpcWithRetry("admin_save_ward_settings", {
        p_ward_id: activeWardId,
        p_admin_code: adminSession.code,
        p_settings: buildSafeWardSettingsPayload({ instructions_banner: encodedBanner })
      });
      if (error || !data || !data.ok) {
        showToast("⚠️ Could not pin broadcast — check signal and try again");
        return;
      }
      if (!wardPayload.ward_settings) wardPayload.ward_settings = {};
      wardPayload.ward_settings.instructions_banner = encodedBanner;
      localStorage.setItem(keyOfflineRoute(activeWardId), JSON.stringify(wardPayload));
      render();
    }

    if (realtimeChannel && realtimeState === "SUBSCRIBED") {
      realtimeChannel.send({
        type: "broadcast",
        event: "broadcast_alert",
        payload: {
          sender_id: CLIENT_INSTANCE_ID,
          ward_id: activeWardId,
          message,
          pinned: pinBanner,
          expires_at: expiresAtMs,
          sent_at: sentAt
        }
      });
    }

    closeModal("broadcast-modal");
    showLiveBroadcastPopup(message, sentAt);
    showToast(
      pinBanner && expiresAtMs
        ? `📢 Broadcast sent (auto-clears in ${formatDriveDuration(broadcastExpiryMins)})!`
        : "📢 Broadcast sent to all connected devices!"
    );
  });
}

function generateRandomPin() {
  const pin = String(Math.floor(1000 + Math.random() * 9000));
  document.getElementById("sec-new-user-code").value = pin;
}

async function resetWardUserCode() {
  const newCode = document.getElementById("sec-new-user-code").value.trim();
  if (newCode.length < 4) return showToast("Code must be at least 4 characters");
  const { data } = await sbClient.rpc("reset_ward_user_code", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_new_code: newCode
  });
  if (data && data.ok) {
    localStorage.setItem(keyUserCode(activeWardId), newCode);
    authVaultPut(keyUserCode(activeWardId), newCode);
    showToast(`Ward User Code reset (v${data.user_code_version})! Old devices revoked.`);
  } else {
    showToast(`Reset failed: ${data ? data.error : "Error"}`);
  }
}

function copyWhatsAppWardInvite() {
  const inputPin = (document.getElementById("sec-new-user-code")?.value || "").trim();
  const savedPin = (localStorage.getItem(keyUserCode(activeWardId)) || "").trim();
  let code = inputPin || savedPin;
  if (!code) {
    const entered = window.prompt(`Enter the Ward Access PIN for ${CFG.WARDS[activeWardId].short} to include in the Family Invite:`, "");
    if (!entered || !entered.trim()) return showToast("Ward PIN required for Family Invite");
    code = entered.trim();
  }
  const w = CFG.WARDS[activeWardId];
  const groupName = (wardPayload && wardPayload.ward_settings && wardPayload.ward_settings.whatsapp_group_name) || w.defaultWaGroup;
  const link = `${CFG.publicBaseUrl}?ward=${activeWardId}`;
  const msg =
    `🎄 *${w.full}*\n` +
    `🎅 *Santa & our Carol Team are coming!*\n\n` +
    `*What you can do in the app:*\n` +
    `• 🕒 *Live ETA & Search* — Find your home’s exact arrival time\n` +
    `• 🗺️ *Live Route Map* — Track Santa & view all carol days\n` +
    `• 🧭 *1-Tap Navigation* — Google Maps, Apple Maps & Waze\n` +
    `• 🎵 *Songbook & Karaoke* — Search pills, color groups, audio & 12pt/14pt print\n` +
    `• 📲 *Heads-Up & Sync* — Instant updates from your Coordinator\n` +
    `• 🌙 *Easy Reading* — Night/Snow theme, Large Print (Aa+) & Offline App\n\n` +
    `📲 *Open App:*\n${link}\n\n` +
    `🔑 *Ward PIN:* \`${code}\`\n` +
    `_(Enter PIN once — stays unlocked! Tap *Install App* at the bottom for offline use.)_`;
  copyText(msg, `Family Invite copied! Select "${groupName}" in WhatsApp`);
  openExternalAppUrl(`https://wa.me/?text=${encodeURIComponent(msg)}`);
}

function copyWhatsAppCoordinatorInvite() {
  const seasonYear = (wardPayload && wardPayload.active_season && wardPayload.active_season.year) || new Date().getFullYear();
  const msg =
    `🎄 *Coordinator Guide — Carol ${seasonYear}* 🎅\n\n` +
    `Plan, optimize & run your ward’s carol smoothly!\n` +
    `• 🗺️ *Route & Stops* — Paste list, auto-sort best drive & edit map pins\n` +
    `• 📅 *Schedule & Ward* — Set days, mins/house & 5m group buffer\n` +
    `• 📣 *Share & Security* — Live broadcasts, WhatsApp invites & PINs\n` +
    `• 🎵 *Songbook Studio* — Color groups, approvals & 12pt/14pt/Pick & Choose print\n\n` +
    `📲 *Open App:*\n${CFG.publicBaseUrl}\n\n` +
    `🔓 Tap *🔒* (top right) → *⚙️* to manage your ward`;
  copyText(msg, "Coordinator Invite copied! Select your Coordinators group in WhatsApp");
  openExternalAppUrl(`https://wa.me/?text=${encodeURIComponent(msg)}`);
}

async function rotateWardAdminCode() {
  if (!isCoordinatorActive() || !sbClient) return;
  const newCode = document.getElementById("sec-new-admin-code").value.trim();
  if (newCode.length < 6) return showToast("Admin code must be at least 6 characters");
  const { data, error } = await callRpcWithRetry("rotate_ward_admin_code", {
    p_ward_id: activeWardId,
    p_admin_code: adminSession.code,
    p_new_code: newCode
  });
  if (!error && data && data.ok) {
    const nextCred = data.admin_token || newCode;
    saveCoordinatorSession(activeWardId, nextCred, adminSession.role || "WARD_ADMIN", !!data.admin_token, newCode);
    document.getElementById("sec-new-admin-code").value = "";
    showToast("Ward Admin Code rotated securely!");
  } else {
    showToast(`Failed: ${(data && data.error) || (error && error.message) || "Error"}`);
  }
}

// ---------- User Settings & Utilities ----------

function toggleAdminCollapse(bodyId, btnEl) {
  const body = document.getElementById(bodyId);
  if (!body) return;
  const opening = body.style.display === "none";
  body.style.display = opening ? "block" : "none";
  if (btnEl) btnEl.setAttribute("aria-expanded", opening ? "true" : "false");
}

function syncAdminDevicePrefPills() {
  const navVal = prefs.primaryNavApp || "google";
  const wakeVal = prefs.autoWakeLock ? "on" : "off";
  const admNav = document.getElementById("adm-cfg-nav-app");
  const admWake = document.getElementById("adm-cfg-wakelock");
  if (admNav) admNav.value = navVal;
  if (admWake) admWake.value = wakeVal;
  document.querySelectorAll("[data-adm-nav]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-adm-nav") === navVal);
  });
  document.querySelectorAll("[data-adm-wake]").forEach((el) => {
    el.classList.toggle("active", el.getAttribute("data-adm-wake") === wakeVal);
  });
}

function setAdminNavPref(val) {
  prefs.primaryNavApp = val || "google";
  savePrefs();
  syncAdminDevicePrefPills();
  render();
  const label = val === "apple" ? "Apple Maps" : val === "waze" ? "Waze" : "Google Maps";
  showToast(`Maps app set to ${label}`);
}

function setAdminWakePref(val) {
  prefs.autoWakeLock = val === "on";
  savePrefs();
  syncAdminDevicePrefPills();
  if (prefs.autoWakeLock) acquireWakeLockIfEnabled();
  else releaseWakeLock();
  showToast(prefs.autoWakeLock ? "Screen Wake Lock: Keep Awake" : "Screen Wake Lock: Off");
}

function openSettingsModal() {
  syncAdminDevicePrefPills();
  const isUnlocked = adminSession.unlocked && adminSession.wardId === activeWardId;
  if (isUnlocked) {
    document.getElementById("admin-modal-title").textContent = `⚙️ Settings & Admin • ${CFG.WARDS[activeWardId].short}`;
    document.getElementById("admin-login-gate").style.display = "none";
    document.getElementById("admin-portal-body").style.display = "block";
    populateAdminControls();
    document.getElementById("admin-modal").classList.add("open");
    return;
  }
  document.getElementById("settings-modal").classList.add("open");
}

function saveAdminAppPrefs() {
  prefs.primaryNavApp = document.getElementById("adm-cfg-nav-app").value;
  prefs.autoWakeLock = document.getElementById("adm-cfg-wakelock").value === "on";
  savePrefs();
  if (prefs.autoWakeLock) acquireWakeLockIfEnabled();
  else releaseWakeLock();
  render();
  showToast("App preferences saved");
}

// Close ANY open modal/popup or Full Screen Map with Escape key
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") {
    closeIosVisualPointer();
    if (mapFullscreen) {
      toggleMapFullscreen();
      return;
    }
    const sbModal = document.getElementById("songbook-modal");
    if (sbModal && sbModal.classList.contains("open") && sbModal.classList.contains("sb-immersive")) {
      if (window.CarolSongbook && window.CarolSongbook.exitImmersive) {
        window.CarolSongbook.exitImmersive(false);
        return;
      }
    }
    document.querySelectorAll(".modal-backdrop.open").forEach((m) => {
      if (m.id === "songbook-modal") closeSongbookModal();
      else m.classList.remove("open");
    });
  }
});

function openFormatHelpModal() {
  document.getElementById("format-help-modal").classList.add("open");
}

function copySampleImportFormat() {
  const sample = document.getElementById("sample-format-box").value;
  document.getElementById("imp-textarea").value = sample;
  copyText(sample, "Sample pasted into importer!");
  closeModal("format-help-modal");
}

function togglePasswordVisibility(inputId, btnEl) {
  const input = document.getElementById(inputId);
  if (!input) return;
  const showing = input.type === "text";
  input.type = showing ? "password" : "text";
  if (btnEl) btnEl.textContent = showing ? "👁️" : "🙈";
}

function toggleSnapshot() {
  snapshotOpen = !snapshotOpen;
  document.getElementById("snapshot-bar").classList.toggle("expanded", snapshotOpen);
  document.getElementById("snapshot-chevron").textContent = snapshotOpen ? "Hide Map ▴" : "Show Map ▾";
}

function toggleGpsTracking() {
  const btn = document.getElementById("btn-gps");
  if (gpsWatchId !== null) {
    navigator.geolocation.clearWatch(gpsWatchId);
    gpsWatchId = null;
    userCoords = null;
    btn.classList.remove("gps-active");
    btn.textContent = "📍 Near Me";
    render();
    return;
  }
  if (!("geolocation" in navigator)) return showToast("GPS not available");
  gpsWatchId = navigator.geolocation.watchPosition(
    (pos) => {
      userCoords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      btn.classList.add("gps-active");
      btn.textContent = "📍 GPS ON";
      render();
    },
    () => showToast("Location permission denied"),
    { enableHighAccuracy: true, maximumAge: 15000 }
  );
}

function handleSearchInput(v) {
  searchQuery = (v || "").trim().toLowerCase();
  document.getElementById("search-clear").classList.toggle("visible", searchQuery.length > 0);
  render();
}
function clearSearch() {
  searchQuery = "";
  document.getElementById("search-input").value = "";
  document.getElementById("search-clear").classList.remove("visible");
  render();
}
function jumpToStop(id) {
  const el = document.getElementById(`card-${id}`);
  if (el) el.scrollIntoView({ behavior: "smooth", block: "center" });
}
function openExternalAppUrl(url) {
  const win = window.open(url, "_blank", "noopener,noreferrer");
  if (!win) {
    window.location.href = url;
  }
}

function copyText(text, toastMsg) {
  const fallbackCopy = () => {
    try {
      const ta = document.createElement("textarea");
      ta.value = text;
      ta.setAttribute("readonly", "");
      ta.style.cssText = "position:fixed;left:-9999px;top:0;opacity:0;";
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    } catch (e) {}
  };
  if (navigator.clipboard && navigator.clipboard.writeText) {
    navigator.clipboard.writeText(text).catch(fallbackCopy);
  } else {
    fallbackCopy();
  }
  if (toastMsg) showToast(toastMsg);
}
function closeModal(id) {
  document.getElementById(id).classList.remove("open");
}
function closeOnBackdrop(e, id) {
  if (e.target.id === id) {
    if (id === "songbook-modal") closeSongbookModal();
    else closeModal(id);
  }
}
window.escapeHtml = function (str) {
  return String(str || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
};
function escapeJs(str) {
  return String(str || "")
    .replace(/\\/g, "\\\\")
    .replace(/'/g, "\\'")
    .replace(/"/g, "&quot;")
    .replace(/\r/g, "\\r")
    .replace(/\n/g, "\\n")
    .replace(/\u2028/g, "\\u2028")
    .replace(/\u2029/g, "\\u2029")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}
window.showToast = function (msg) {
  const t = document.getElementById("toast");
  t.textContent = msg;
  t.classList.add("show");
  clearTimeout(window._tt);
  window._tt = setTimeout(() => t.classList.remove("show"), 2600);
};

// iPhone Safari / PWA BFCache Resume: refresh session, wake lock & live state when returning from Maps/WhatsApp
window.addEventListener("pageshow", (ev) => {
  if (!ev || !ev.persisted) return;
  restoreCoordinatorSession(activeWardId);
  applyUiPrefs();
  acquireWakeLockIfEnabled();
  if (wardPayload && activeWriteCount === 0) {
    syncLiveStateSmart({ silent: true, manual: false, forceFull: false });
  }
});

// Boot App
updateInstallBarVisibility();
bootActiveWard();
