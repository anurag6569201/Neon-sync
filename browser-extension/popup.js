/* Neon Sync Video Companion — Popup UI Controller */

const DEFAULT_SERVER_URL = "http://127.0.0.1:8000";

const $ = (id) => document.getElementById(id);

let activeTab = null;
let currentServerUrl = DEFAULT_SERVER_URL;
let lastQueuedJobId = "";
let isRecording = false;

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return "";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val >= 10 || idx === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[idx]}`;
}

function summarizeUrl(rawUrl) {
  try {
    const u = new URL(rawUrl);
    const segs = u.pathname.split("/").filter(Boolean);
    const tail = segs.length > 0 ? segs[segs.length - 1] : u.hostname;
    return {
      name: decodeURIComponent(tail).slice(0, 48) || u.hostname,
      host: u.hostname,
    };
  } catch {
    return { name: rawUrl.slice(0, 48), host: "" };
  }
}

function showToast(message, ok = true, openUrl = null) {
  const toast = $("toast");
  toast.textContent = "";
  toast.className = `toast ${ok ? "toast-ok" : "toast-err"}`;
  const msgSpan = document.createElement("span");
  msgSpan.textContent = message;
  toast.appendChild(msgSpan);
  if (openUrl) {
    const link = document.createElement("a");
    link.href = openUrl;
    link.target = "_blank";
    link.rel = "noopener noreferrer";
    link.textContent = "Open Studio ↗";
    toast.appendChild(link);
  }
}

async function checkHealth() {
  const pill = $("server-pill");
  pill.className = "pill pill-checking";
  pill.textContent = "Checking…";
  const res = await chrome.runtime.sendMessage({ type: "CHECK_SERVER_HEALTH" });
  currentServerUrl = res?.serverUrl || DEFAULT_SERVER_URL;
  if (res?.ok) {
    pill.className = "pill pill-ok";
    pill.textContent = "Connected";
    pill.title = `Connected to ${currentServerUrl} (${res.data?.capabilities_ready ?? "?"}/${res.data?.capabilities_total ?? "?"} engines ready)`;
  } else {
    pill.className = "pill pill-err";
    pill.textContent = "Offline";
    pill.title = res?.error || `Cannot reach ${currentServerUrl}`;
  }
}

async function loadSettingsIntoForm() {
  const stored = await chrome.storage.local.get({
    serverUrl: DEFAULT_SERVER_URL,
    basicAuthUser: "",
    basicAuthPass: "",
    videoQuality: "best",
    videoContainer: "mp4",
  });
  $("cfg-server-url").value = stored.serverUrl || DEFAULT_SERVER_URL;
  $("cfg-auth-user").value = stored.basicAuthUser || "";
  $("cfg-auth-pass").value = stored.basicAuthPass || "";
  $("quality-select").value = stored.videoQuality || "best";
  $("container-select").value = stored.videoContainer || "mp4";
}

async function sendUrlToNeonSync(url, triggerBtn, allowBrowserFallback = false) {
  if (!activeTab) return;
  const origText = triggerBtn.textContent;
  triggerBtn.disabled = true;
  triggerBtn.textContent = "Sending…";

  try {
    const res = await chrome.runtime.sendMessage({
      type: "SEND_TO_NEON_SYNC",
      tabId: activeTab.id,
      url,
      pageUrl: activeTab.url || "",
      tabTitle: activeTab.title || "",
      videoQuality: $("quality-select").value,
      videoContainer: $("container-select").value,
      allowBrowserFallback,
    });
    if (res?.ok) {
      triggerBtn.textContent = "Queued ✓";
      const jobId = res.job?.job_id || "";
      lastQueuedJobId = jobId;
      const base = (res.serverUrl || currentServerUrl).replace(/\/+$/, "");
      const studioUrl = jobId ? `${base}/?job=${encodeURIComponent(jobId)}` : `${base}/`;
      showToast("Download queued in Neon Sync!", true, studioUrl);
      setTimeout(() => {
        triggerBtn.disabled = false;
        triggerBtn.textContent = origText;
      }, 1800);
    } else {
      triggerBtn.disabled = false;
      triggerBtn.textContent = origText;
      if (res?.authRequired) {
        $("settings-panel").classList.remove("hidden");
      }
      showToast(res?.error || "Could not queue download.", false);
    }
  } catch (err) {
    triggerBtn.disabled = false;
    triggerBtn.textContent = origText;
    showToast(String(err?.message || err), false);
  }
}

function renderStreams(streams) {
  const list = $("stream-list");
  $("stream-count").textContent = String(streams.length);
  list.textContent = "";

  if (streams.length === 0) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    empty.textContent =
      "Start playing a video on this tab to detect HLS, DASH, iframe, or direct video streams.";
    list.appendChild(empty);
    return;
  }

  for (const s of streams) {
    const card = document.createElement("div");
    card.className = "stream-card";

    const meta = document.createElement("div");
    meta.className = "stream-meta";

    const badges = document.createElement("div");
    badges.className = "stream-badges";

    const kindTag = document.createElement("span");
    kindTag.className = `tag tag-${s.kind}`;
    kindTag.textContent = s.kind.toUpperCase();
    badges.appendChild(kindTag);

    if (s.isIframe) {
      const iframeTag = document.createElement("span");
      iframeTag.className = "tag tag-subtle";
      iframeTag.textContent = "IFRAME";
      badges.appendChild(iframeTag);
    }
    if (s.hasSessionHeaders) {
      const sessTag = document.createElement("span");
      sessTag.className = "tag tag-subtle";
      sessTag.textContent = "SESSION";
      sessTag.title = "Captured browser session headers will be forwarded securely to local Neon Sync";
      badges.appendChild(sessTag);
    }
    const sizeText = formatBytes(s.sizeBytes);
    if (sizeText) {
      const sizeTag = document.createElement("span");
      sizeTag.className = "tag tag-subtle";
      sizeTag.textContent = sizeText;
      badges.appendChild(sizeTag);
    }

    const { name, host } = summarizeUrl(s.url);
    const nameEl = document.createElement("div");
    nameEl.className = "stream-name";
    nameEl.textContent = name;
    nameEl.title = s.url;

    const hostEl = document.createElement("div");
    hostEl.className = "stream-host";
    hostEl.textContent = `${s.label} • ${host}`;

    meta.appendChild(badges);
    meta.appendChild(nameEl);
    meta.appendChild(hostEl);

    const dlBtn = document.createElement("button");
    dlBtn.className = "btn btn-primary btn-sm";
    dlBtn.textContent = "Download";
    dlBtn.addEventListener("click", () => sendUrlToNeonSync(s.url, dlBtn, false));

    card.appendChild(meta);
    card.appendChild(dlBtn);
    list.appendChild(card);
  }
}

async function inspectPageFallback() {
  if (!activeTab || !activeTab.id || !/^https?:\/\//i.test(activeTab.url || "")) return;
  try {
    const info = await chrome.tabs.sendMessage(activeTab.id, { type: "INSPECT_PAGE_VIDEOS" });
    if (info?.ok && !info.drmKeySystem && info.videoCount > 0) {
      const btn = $("record-btn");
      btn.classList.remove("hidden");
      isRecording = Boolean(info.isRecording);
      updateRecordButton();
    }
  } catch {
    // Content script not present on restricted pages (chrome://, extensions, etc.)
  }
}

function updateRecordButton() {
  const btn = $("record-btn");
  if (isRecording) {
    btn.classList.add("recording");
    btn.textContent = "■ Stop & Save Recording (.webm)";
  } else {
    btn.classList.remove("recording");
    btn.textContent = "● Record Playing Video (Live Fallback)";
  }
}

async function refreshTabState() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  activeTab = tab || null;
  if (!activeTab || typeof activeTab.id !== "number") return;

  const isHttp = /^https?:\/\//i.test(activeTab.url || "");
  $("send-page-btn").disabled = !isHttp;

  const state = await chrome.runtime.sendMessage({
    type: "GET_TAB_STATE",
    tabId: activeTab.id,
    pageUrl: activeTab.url || "",
    tabTitle: activeTab.title || "",
  });

  if (state?.drmDetected) {
    $("drm-banner").classList.remove("hidden");
    $("drm-reason").textContent =
      `${state.drmReason || "DRM detected"}. Neon Sync strictly skips DRM-protected streaming services.`;
    $("controls-bar").classList.add("hidden");
    $("send-page-btn").disabled = true;
    $("record-btn").classList.add("hidden");
    renderStreams([]);
    return;
  }

  $("drm-banner").classList.add("hidden");
  $("controls-bar").classList.remove("hidden");
  renderStreams(state?.streams || []);
  await inspectPageFallback();
}

document.addEventListener("DOMContentLoaded", async () => {
  await loadSettingsIntoForm();
  await Promise.all([checkHealth(), refreshTabState()]);

  $("settings-toggle").addEventListener("click", () => {
    $("settings-panel").classList.toggle("hidden");
  });

  $("save-settings-btn").addEventListener("click", async () => {
    const serverUrl = ($("cfg-server-url").value || DEFAULT_SERVER_URL).trim().replace(/\/+$/, "");
    await chrome.storage.local.set({
      serverUrl,
      basicAuthUser: $("cfg-auth-user").value.trim(),
      basicAuthPass: $("cfg-auth-pass").value,
    });
    $("settings-panel").classList.add("hidden");
    await checkHealth();
    showToast("Settings saved.", true);
  });

  $("open-studio-btn").addEventListener("click", () => {
    const base = currentServerUrl.replace(/\/+$/, "");
    const url = lastQueuedJobId ? `${base}/?job=${encodeURIComponent(lastQueuedJobId)}` : `${base}/`;
    chrome.tabs.create({ url });
  });

  $("quality-select").addEventListener("change", () => {
    chrome.storage.local.set({ videoQuality: $("quality-select").value });
  });

  $("container-select").addEventListener("change", () => {
    chrome.storage.local.set({ videoContainer: $("container-select").value });
  });

  $("clear-btn").addEventListener("click", async () => {
    if (!activeTab) return;
    await chrome.runtime.sendMessage({ type: "CLEAR_TAB_STREAMS", tabId: activeTab.id });
    renderStreams([]);
  });

  $("send-page-btn").addEventListener("click", () => {
    if (!activeTab?.url) return;
    sendUrlToNeonSync(activeTab.url, $("send-page-btn"), true);
  });

  $("record-btn").addEventListener("click", async () => {
    if (!activeTab?.id) return;
    const actionType = isRecording ? "STOP_VIDEO_RECORDING" : "START_VIDEO_RECORDING";
    try {
      const res = await chrome.tabs.sendMessage(activeTab.id, { type: actionType });
      if (!res?.ok) {
        showToast(res?.error || "Recording failed.", false);
        return;
      }
      isRecording = Boolean(res.isRecording);
      updateRecordButton();
      if (res.saved) {
        showToast("Recording saved to your browser Downloads folder.", true);
      } else if (isRecording) {
        showToast("Recording live video… click Stop when done.", true);
      }
    } catch {
      showToast("Could not access the video element on this page.", false);
    }
  });
});
