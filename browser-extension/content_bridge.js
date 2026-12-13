/* Neon Sync — ISOLATED-world content bridge relaying DRM notices and popup commands. */

(() => {
  window.addEventListener("__neon_sync_drm__", (event) => {
    const keySystem = event?.detail?.keySystem || "EME";
    chrome.runtime.sendMessage({ type: "DRM_DETECTED", keySystem }).catch(() => {});
  });

  function sendMainCommand(action) {
    return new Promise((resolve) => {
      const requestId = `ns_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const timer = setTimeout(() => {
        window.removeEventListener("__neon_sync_reply__", onReply);
        resolve({ ok: false, error: "Page did not respond." });
      }, 1500);

      function onReply(event) {
        const detail = event?.detail;
        if (!detail || detail.requestId !== requestId) return;
        clearTimeout(timer);
        window.removeEventListener("__neon_sync_reply__", onReply);
        resolve(detail.payload || { ok: false });
      }

      window.addEventListener("__neon_sync_reply__", onReply);
      window.dispatchEvent(
        new CustomEvent("__neon_sync_cmd__", {
          detail: { requestId, action },
        })
      );
    });
  }

  chrome.runtime.onMessage.addListener((msg, _sender, sendResponse) => {
    if (!msg || typeof msg.type !== "string") return false;
    if (msg.type === "INSPECT_PAGE_VIDEOS") {
      sendMainCommand("INSPECT").then(sendResponse);
      return true;
    }
    if (msg.type === "START_VIDEO_RECORDING") {
      sendMainCommand("START_RECORD").then(sendResponse);
      return true;
    }
    if (msg.type === "STOP_VIDEO_RECORDING") {
      sendMainCommand("STOP_RECORD").then(sendResponse);
      return true;
    }
    return false;
  });
})();
