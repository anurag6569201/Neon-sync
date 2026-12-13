/* Neon Sync Video Companion — MV3 Background Service Worker
 *
 * Passively detects non-DRM HLS (.m3u8), DASH (.mpd), progressive video/audio,
 * and embedded iframe streams per tab, captures exact request headers in memory
 * only, and forwards jobs to local Neon Sync (default http://127.0.0.1:8000).
 *
 * Strictly skips DRM-protected subscription platforms and any page using EME DRM.
 */

const DEFAULT_SERVER_URL = "http://127.0.0.1:8000";

const DRM_PLATFORM_DOMAINS = [
  "netflix.com",
  "disneyplus.com",
  "primevideo.com",
  "max.com",
  "hbomax.com",
  "hulu.com",
  "tv.apple.com",
  "peacocktv.com",
  "paramountplus.com",
  "hotstar.com",
  "jiocinema.com",
  "sonyliv.com",
  "zee5.com",
  "discoveryplus.com",
  "showtime.com",
  "starz.com",
];

const AD_TRACKER_HOSTS = [
  "doubleclick.net",
  "googlesyndication.com",
  "google-analytics.com",
  "googletagmanager.com",
  "facebook.net",
  "adservice.",
  "imasdk.googleapis.com",
];

const ALLOWED_HEADER_MAP = {
  referer: "Referer",
  origin: "Origin",
  "user-agent": "User-Agent",
  accept: "Accept",
  "accept-language": "Accept-Language",
  cookie: "Cookie",
  authorization: "Authorization",
};

const SEGMENT_RE = /\.(?:ts|m4s|cmfv|cmfa|m4f|key)(?:\?|$)|init\.(?:mp4|m4s)|\/range\/\d+-\d+|[?&](?:range|bytestart|byterange)=/i;

const MAX_PENDING_REQUESTS = 500;
const MAX_STREAMS_PER_TAB = 40;

/** @type {Map<string, Record<string, string>>} */
const pendingRequestHeaders = new Map();

/**
 * @typedef {Object} StreamEntry
 * @property {string} url
 * @property {"hls"|"dash"|"video"|"audio"} kind
 * @property {string} mimeType
 * @property {number|null} sizeBytes
 * @property {number} frameId
 * @property {boolean} isIframe
 * @property {number} score
 * @property {string} label
 * @property {number} detectedAt
 * @property {Record<string, string>} headers
 */

/**
 * @typedef {Object} TabState
 * @property {Map<string, StreamEntry>} streams
 * @property {boolean} drmDetected
 * @property {string} drmReason
 * @property {string} pageUrl
 * @property {string} tabTitle
 */

/** @type {Map<number, TabState>} */
const tabStates = new Map();

function getHostname(rawUrl) {
  try {
    return new URL(rawUrl).hostname.toLowerCase();
  } catch {
    return "";
  }
}

function isDrmPlatformUrl(rawUrl) {
  const host = getHostname(rawUrl);
  if (!host) return false;
  return DRM_PLATFORM_DOMAINS.some((d) => host === d || host.endsWith(`.${d}`));
}

function isAdHost(host) {
  return AD_TRACKER_HOSTS.some((ad) => host.includes(ad));
}

function getOrCreateTabState(tabId) {
  let state = tabStates.get(tabId);
  if (!state) {
    state = {
      streams: new Map(),
      drmDetected: false,
      drmReason: "",
      pageUrl: "",
      tabTitle: "",
    };
    tabStates.set(tabId, state);
  }
  return state;
}

function updateBadge(tabId) {
  if (tabId < 0) return;
  const state = tabStates.get(tabId);
  if (!state) {
    chrome.action.setBadgeText({ tabId, text: "" }).catch(() => {});
    return;
  }
  if (state.drmDetected) {
    chrome.action.setBadgeText({ tabId, text: "DRM" }).catch(() => {});
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#64748b" }).catch(() => {});
    return;
  }
  const count = state.streams.size;
  chrome.action.setBadgeText({ tabId, text: count > 0 ? String(count) : "" }).catch(() => {});
  if (count > 0) {
    chrome.action.setBadgeBackgroundColor({ tabId, color: "#06b6d4" }).catch(() => {});
  }
}

function parseTotalSize(responseHeaders) {
  let contentLength = null;
  let contentRangeTotal = null;
  for (const h of responseHeaders || []) {
    const name = (h.name || "").toLowerCase();
    const val = (h.value || "").trim();
    if (name === "content-range") {
      const m = val.match(/\/(\d+)\s*$/);
      if (m) contentRangeTotal = Number.parseInt(m[1], 10);
    } else if (name === "content-length" && /^\d+$/.test(val)) {
      contentLength = Number.parseInt(val, 10);
    }
  }
  return contentRangeTotal ?? contentLength;
}

function getHeaderValue(headers, targetName) {
  const low = targetName.toLowerCase();
  for (const h of headers || []) {
    if ((h.name || "").toLowerCase() === low) {
      return (h.value || "").trim();
    }
  }
  return "";
}

function classifyMediaResponse(url, responseHeaders) {
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    return null;
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return null;
  const host = parsed.hostname.toLowerCase();
  if (isAdHost(host) || isDrmPlatformUrl(url)) return null;
  if (SEGMENT_RE.test(url)) return null;

  const ctRaw = getHeaderValue(responseHeaders, "content-type");
  const ct = ctRaw.split(";")[0].trim().toLowerCase();
  const pathLower = parsed.pathname.toLowerCase();
  const totalSize = parseTotalSize(responseHeaders);

  const extMatch = pathLower.match(/\.([a-z0-9]{2,5})$/);
  const ext = extMatch ? `.${extMatch[1]}` : "";

  if (ext === ".m3u8" || ct === "application/vnd.apple.mpegurl" || ct === "application/x-mpegurl") {
    return {
      kind: "hls",
      mimeType: "application/vnd.apple.mpegurl",
      score: pathLower.includes("master") || pathLower.includes("playlist") ? 105 : 100,
      sizeBytes: totalSize,
      label: "HLS Stream",
    };
  }
  if (ext === ".mpd" || ct === "application/dash+xml") {
    return {
      kind: "dash",
      mimeType: "application/dash+xml",
      score: 98,
      sizeBytes: totalSize,
      label: "DASH Stream",
    };
  }
  if (ct.startsWith("video/") || [".mp4", ".webm", ".mov", ".mkv", ".m4v"].includes(ext)) {
    if (totalSize !== null && totalSize < 50_000) return null;
    const fmt = (ext.replace(".", "") || ct.split("/")[1] || "mp4").toUpperCase();
    return {
      kind: "video",
      mimeType: ct || "video/mp4",
      score: 85,
      sizeBytes: totalSize,
      label: `${fmt} Video`,
    };
  }
  if (ct.startsWith("audio/") || [".mp3", ".m4a", ".opus", ".ogg", ".aac", ".flac"].includes(ext)) {
    if (totalSize !== null && totalSize < 20_000) return null;
    const fmt = (ext.replace(".", "") || ct.split("/")[1] || "mp3").toUpperCase();
    return {
      kind: "audio",
      mimeType: ct || "audio/mpeg",
      score: 70,
      sizeBytes: totalSize,
      label: `${fmt} Audio`,
    };
  }
  return null;
}

function sanitizeCapturedHeaders(rawHeaders) {
  /** @type {Record<string, string>} */
  const out = {};
  for (const h of rawHeaders || []) {
    const canonical = ALLOWED_HEADER_MAP[(h.name || "").toLowerCase()];
    if (!canonical) continue;
    const val = (h.value || "").trim();
    if (!val || val.length > 4096 || /[\r\n\x00]/.test(val)) continue;
    out[canonical] = val;
  }
  return out;
}

// 1. Capture outgoing request headers (including Referer, Origin, Cookie, User-Agent) in memory
chrome.webRequest.onBeforeSendHeaders.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const state = tabStates.get(details.tabId);
    if (state && state.drmDetected) return;
    if (isDrmPlatformUrl(details.url)) return;

    const captured = sanitizeCapturedHeaders(details.requestHeaders);
    if (Object.keys(captured).length > 0) {
      pendingRequestHeaders.set(details.requestId, captured);
      if (pendingRequestHeaders.size > MAX_PENDING_REQUESTS) {
        const oldestKey = pendingRequestHeaders.keys().next().value;
        if (oldestKey) pendingRequestHeaders.delete(oldestKey);
      }
    }
  },
  { urls: ["http://*/*", "https://*/*"] },
  ["requestHeaders", "extraHeaders"]
);

// 2. Inspect response headers across main frame + ALL embedded iframes
chrome.webRequest.onHeadersReceived.addListener(
  (details) => {
    if (details.tabId < 0) return;
    const reqHeaders = pendingRequestHeaders.get(details.requestId) || {};
    pendingRequestHeaders.delete(details.requestId);

    if (details.statusCode !== 200 && details.statusCode !== 206) return;

    const state = getOrCreateTabState(details.tabId);
    if (state.drmDetected) return;

    if (state.pageUrl && isDrmPlatformUrl(state.pageUrl)) {
      state.drmDetected = true;
      state.drmReason = "DRM-protected streaming platform";
      state.streams.clear();
      updateBadge(details.tabId);
      return;
    }

    const classified = classifyMediaResponse(details.url, details.responseHeaders);
    if (!classified) return;

    const existing = state.streams.get(details.url);
    const mergedHeaders = {
      ...(existing ? existing.headers : {}),
      ...reqHeaders,
    };
    if (!mergedHeaders.Referer && state.pageUrl) {
      mergedHeaders.Referer = state.pageUrl;
    }

    state.streams.set(details.url, {
      url: details.url,
      kind: classified.kind,
      mimeType: classified.mimeType,
      sizeBytes: classified.sizeBytes ?? (existing ? existing.sizeBytes : null),
      frameId: details.frameId,
      isIframe: details.frameId !== 0,
      score: Math.max(classified.score, existing ? existing.score : 0),
      label: classified.label,
      detectedAt: Date.now(),
      headers: mergedHeaders,
    });

    if (state.streams.size > MAX_STREAMS_PER_TAB) {
      const oldestUrl = state.streams.keys().next().value;
      if (oldestUrl) state.streams.delete(oldestUrl);
    }

    updateBadge(details.tabId);
  },
  { urls: ["http://*/*", "https://*/*"] },
  ["responseHeaders"]
);

chrome.webRequest.onErrorOccurred.addListener(
  (details) => {
    pendingRequestHeaders.delete(details.requestId);
  },
  { urls: ["http://*/*", "https://*/*"] }
);

// 3. Track tab navigations & clean up state
chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.url) {
    const state = getOrCreateTabState(tabId);
    const prevBase = (state.pageUrl || "").split("#")[0];
    const nextBase = changeInfo.url.split("#")[0];
    if (prevBase !== nextBase) {
      state.streams.clear();
      state.drmDetected = isDrmPlatformUrl(changeInfo.url);
      state.drmReason = state.drmDetected ? "DRM-protected streaming platform" : "";
    }
    state.pageUrl = changeInfo.url;
    state.tabTitle = tab.title || state.tabTitle;
    updateBadge(tabId);
  } else if (changeInfo.title) {
    const state = tabStates.get(tabId);
    if (state) state.tabTitle = changeInfo.title;
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  tabStates.delete(tabId);
});

async function getSettings() {
  const stored = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER_URL,
    basicAuthUser: "",
    basicAuthPass: "",
  });
  const serverUrl = (stored.serverUrl || DEFAULT_SERVER_URL).trim().replace(/\/+$/, "");
  return {
    serverUrl,
    basicAuthUser: (stored.basicAuthUser || "").trim(),
    basicAuthPass: stored.basicAuthPass || "",
  };
}

function buildApiHeaders(settings, includeJson = false) {
  /** @type {Record<string, string>} */
  const headers = {};
  if (includeJson) headers["Content-Type"] = "application/json";
  if (settings.basicAuthUser && settings.basicAuthPass) {
    const encoded = btoa(`${settings.basicAuthUser}:${settings.basicAuthPass}`);
    headers.Authorization = `Basic ${encoded}`;
  }
  return headers;
}

function serializeStreamsForUi(state) {
  return Array.from(state.streams.values())
    .sort((a, b) => b.score - a.score || (b.sizeBytes || 0) - (a.sizeBytes || 0) || b.detectedAt - a.detectedAt)
    .map((entry) => ({
      url: entry.url,
      kind: entry.kind,
      mimeType: entry.mimeType,
      sizeBytes: entry.sizeBytes,
      isIframe: entry.isIframe,
      label: entry.label,
      detectedAt: entry.detectedAt,
      hasSessionHeaders: Boolean(entry.headers.Cookie || entry.headers.Authorization),
      hasReferer: Boolean(entry.headers.Referer),
    }));
}

function sanitizePrefix(title) {
  return (title || "")
    .replace(/[^\w\s-]/g, " ")
    .replace(/\s+/g, "_")
    .trim()
    .slice(0, 48);
}

// 4. Message bus between content scripts & popup
chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== "string") return false;

  if (msg.type === "DRM_DETECTED") {
    const tabId = sender.tab?.id;
    if (typeof tabId === "number" && tabId >= 0) {
      const state = getOrCreateTabState(tabId);
      state.drmDetected = true;
      state.drmReason = msg.keySystem
        ? `Page uses EME DRM (${msg.keySystem})`
        : "Page uses EME DRM protection";
      state.streams.clear();
      updateBadge(tabId);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "GET_TAB_STATE") {
    const tabId = msg.tabId;
    const state = getOrCreateTabState(tabId);
    if (msg.pageUrl) {
      state.pageUrl = msg.pageUrl;
      if (isDrmPlatformUrl(msg.pageUrl)) {
        state.drmDetected = true;
        state.drmReason = "DRM-protected streaming platform";
        state.streams.clear();
        updateBadge(tabId);
      }
    }
    if (msg.tabTitle) state.tabTitle = msg.tabTitle;
    sendResponse({
      ok: true,
      drmDetected: state.drmDetected,
      drmReason: state.drmReason,
      pageUrl: state.pageUrl,
      tabTitle: state.tabTitle,
      streams: serializeStreamsForUi(state),
    });
    return false;
  }

  if (msg.type === "CLEAR_TAB_STREAMS") {
    const state = tabStates.get(msg.tabId);
    if (state) {
      state.streams.clear();
      updateBadge(msg.tabId);
    }
    sendResponse({ ok: true });
    return false;
  }

  if (msg.type === "CHECK_SERVER_HEALTH") {
    (async () => {
      const settings = await getSettings();
      try {
        const resp = await fetch(`${settings.serverUrl}/v1/health`, {
          method: "GET",
          headers: buildApiHeaders(settings, false),
        });
        if (!resp.ok) {
          sendResponse({ ok: false, status: resp.status, serverUrl: settings.serverUrl });
          return;
        }
        const data = await resp.json();
        sendResponse({ ok: true, data, serverUrl: settings.serverUrl });
      } catch (err) {
        sendResponse({
          ok: false,
          error: String(err?.message || err),
          serverUrl: settings.serverUrl,
        });
      }
    })();
    return true;
  }

  if (msg.type === "SEND_TO_NEON_SYNC") {
    (async () => {
      const settings = await getSettings();
      const state = tabStates.get(msg.tabId);
      if (state && state.drmDetected) {
        sendResponse({
          ok: false,
          error: "DRM-protected content is not supported by Neon Sync.",
        });
        return;
      }

      const targetUrl = msg.url;
      if (!targetUrl || isDrmPlatformUrl(targetUrl)) {
        sendResponse({
          ok: false,
          error: "DRM-protected or invalid URL cannot be downloaded.",
        });
        return;
      }

      const streamEntry = state?.streams.get(targetUrl);
      const requestHeaders = streamEntry ? { ...streamEntry.headers } : {};
      if (!requestHeaders.Referer && msg.pageUrl && msg.pageUrl !== targetUrl) {
        requestHeaders.Referer = msg.pageUrl;
      }

      const isAudioPreset = msg.videoQuality === "audio_mp3";
      const payload = {
        url: targetUrl,
        mode: isAudioPreset ? "audio" : "video",
        video_quality: isAudioPreset ? "best" : msg.videoQuality || "best",
        video_container: isAudioPreset ? "auto" : msg.videoContainer || "mp4",
        audio_format: isAudioPreset ? "mp3" : null,
        audio_bitrate: isAudioPreset ? "320k" : "auto",
        allow_browser_fallback: Boolean(msg.allowBrowserFallback),
        custom_filename_prefix: sanitizePrefix(msg.tabTitle),
        request_headers: requestHeaders,
      };

      try {
        const resp = await fetch(`${settings.serverUrl}/v1/jobs`, {
          method: "POST",
          headers: buildApiHeaders(settings, true),
          body: JSON.stringify(payload),
        });
        if (resp.status === 401) {
          sendResponse({
            ok: false,
            authRequired: true,
            serverUrl: settings.serverUrl,
            error: "Neon Sync requires Basic Auth. Open Settings (gear icon) and add your credentials.",
          });
          return;
        }
        const data = await resp.json().catch(() => ({}));
        if (!resp.ok) {
          const detailMsg =
            (typeof data?.detail === "object" ? data.detail?.message : data?.detail) ||
            `Server returned HTTP ${resp.status}`;
          sendResponse({
            ok: false,
            serverUrl: settings.serverUrl,
            error: detailMsg,
          });
          return;
        }
        sendResponse({
          ok: true,
          job: data,
          serverUrl: settings.serverUrl,
        });
      } catch (err) {
        sendResponse({
          ok: false,
          serverUrl: settings.serverUrl,
          error: `Could not reach Neon Sync at ${settings.serverUrl}. Is ./scripts/run-local.sh running?`,
        });
      }
    })();
    return true;
  }

  return false;
});
