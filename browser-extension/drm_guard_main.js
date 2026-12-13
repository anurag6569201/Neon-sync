/* Neon Sync — MAIN-world passive DRM detector & non-DRM MediaRecorder fallback.
 *
 * 1. Passively observes navigator.requestMediaKeySystemAccess so DRM-protected
 *    streams are detected and skipped respectfully.
 * 2. Inspects non-DRM <video> elements (including open Shadow DOM) and provides
 *    an opt-in captureStream() + MediaRecorder fallback for live/canvas/WebRTC
 *    streams that have no downloadable URL.
 */

(() => {
  if (window.__neonSyncMainHooked) return;
  window.__neonSyncMainHooked = true;

  let drmKeySystem = "";
  let activeRecorder = null;
  let recordedChunks = [];

  function notifyDrm(keySystem) {
    drmKeySystem = String(keySystem || "EME");
    if (activeRecorder && activeRecorder.state === "recording") {
      try {
        activeRecorder.stop();
      } catch {
        // ignore
      }
      activeRecorder = null;
      recordedChunks = [];
    }
    window.dispatchEvent(
      new CustomEvent("__neon_sync_drm__", {
        detail: { keySystem: drmKeySystem },
      })
    );
  }

  // Passive EME DRM observation (never bypasses or alters EME behavior)
  try {
    if (navigator.requestMediaKeySystemAccess) {
      const orig = navigator.requestMediaKeySystemAccess.bind(navigator);
      navigator.requestMediaKeySystemAccess = function (keySystem, configs) {
        notifyDrm(keySystem);
        return orig(keySystem, configs);
      };
    }
  } catch {
    // ignore
  }

  function collectVideos(root, out) {
    try {
      const nodes = root.querySelectorAll("*");
      for (const el of nodes) {
        if (el.tagName === "VIDEO") out.push(el);
        if (el.shadowRoot) collectVideos(el.shadowRoot, out);
      }
    } catch {
      // ignore
    }
  }

  function findBestVideo() {
    const videos = [];
    collectVideos(document, videos);
    if (videos.length === 0) return null;
    videos.sort((a, b) => {
      const aPlaying = !a.paused && !a.ended && a.readyState >= 2 ? 1 : 0;
      const bPlaying = !b.paused && !b.ended && b.readyState >= 2 ? 1 : 0;
      if (aPlaying !== bPlaying) return bPlaying - aPlaying;
      const aArea = (a.videoWidth || 0) * (a.videoHeight || 0);
      const bArea = (b.videoWidth || 0) * (b.videoHeight || 0);
      return bArea - aArea;
    });
    return videos[0];
  }

  function reply(requestId, payload) {
    window.dispatchEvent(
      new CustomEvent("__neon_sync_reply__", {
        detail: { requestId, payload },
      })
    );
  }

  window.addEventListener("__neon_sync_cmd__", (event) => {
    const { requestId, action } = event.detail || {};
    if (!requestId || !action) return;

    if (action === "INSPECT") {
      const videos = [];
      collectVideos(document, videos);
      const best = findBestVideo();
      const hasMediaKeys = Boolean(best && best.mediaKeys);
      if (hasMediaKeys && !drmKeySystem) {
        notifyDrm("HTMLMediaElement.mediaKeys");
      }
      reply(requestId, {
        ok: true,
        drmKeySystem,
        videoCount: videos.length,
        isRecording: Boolean(activeRecorder && activeRecorder.state === "recording"),
        bestVideo: best
          ? {
              playing: !best.paused && !best.ended && best.readyState >= 2,
              width: best.videoWidth || 0,
              height: best.videoHeight || 0,
              duration: Number.isFinite(best.duration) ? best.duration : null,
              isBlob: String(best.currentSrc || "").startsWith("blob:"),
            }
          : null,
      });
      return;
    }

    if (action === "START_RECORD") {
      if (drmKeySystem) {
        reply(requestId, { ok: false, error: "DRM-protected playback cannot be recorded." });
        return;
      }
      if (activeRecorder && activeRecorder.state === "recording") {
        reply(requestId, { ok: true, isRecording: true });
        return;
      }
      const video = findBestVideo();
      if (!video) {
        reply(requestId, { ok: false, error: "No active <video> element found in this frame." });
        return;
      }
      if (video.mediaKeys) {
        notifyDrm("HTMLMediaElement.mediaKeys");
        reply(requestId, { ok: false, error: "DRM-protected playback cannot be recorded." });
        return;
      }
      const captureFn = video.captureStream || video.mozCaptureStream;
      if (typeof captureFn !== "function") {
        reply(requestId, { ok: false, error: "This browser does not support video captureStream()." });
        return;
      }
      try {
        const stream = captureFn.call(video);
        const mimeCandidates = [
          "video/webm;codecs=vp9,opus",
          "video/webm;codecs=vp8,opus",
          "video/webm",
        ];
        const mimeType = mimeCandidates.find((m) => MediaRecorder.isTypeSupported(m)) || "";
        recordedChunks = [];
        activeRecorder = mimeType ? new MediaRecorder(stream, { mimeType }) : new MediaRecorder(stream);
        activeRecorder.ondataavailable = (e) => {
          if (e.data && e.data.size > 0) recordedChunks.push(e.data);
        };
        activeRecorder.onstop = () => {
          if (recordedChunks.length === 0) return;
          const blob = new Blob(recordedChunks, { type: mimeType || "video/webm" });
          recordedChunks = [];
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          const safeTitle = (document.title || "neon_sync_capture")
            .replace(/[^\w\s-]/g, " ")
            .replace(/\s+/g, "_")
            .trim()
            .slice(0, 48) || "neon_sync_capture";
          a.href = url;
          a.download = `${safeTitle}.webm`;
          document.body.appendChild(a);
          a.click();
          a.remove();
          setTimeout(() => URL.revokeObjectURL(url), 15_000);
        };
        activeRecorder.start(1000);
        reply(requestId, { ok: true, isRecording: true });
      } catch (err) {
        activeRecorder = null;
        reply(requestId, {
          ok: false,
          error: `Could not capture video stream (${err?.message || "cross-origin or tainted media"}).`,
        });
      }
      return;
    }

    if (action === "STOP_RECORD") {
      if (activeRecorder && activeRecorder.state === "recording") {
        try {
          activeRecorder.stop();
        } catch {
          // ignore
        }
        activeRecorder = null;
        reply(requestId, { ok: true, isRecording: false, saved: true });
        return;
      }
      reply(requestId, { ok: true, isRecording: false, saved: false });
    }
  });
})();
