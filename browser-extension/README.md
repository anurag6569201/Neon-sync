# Neon Sync — Video Companion (Browser Extension)

Detect non-DRM videos playing in Chrome, Brave, Edge, or Arc — including **HLS (`.m3u8`)**, **DASH (`.mpd`)**, **embedded cross-origin `<iframe>` players**, and **progressive MP4/WebM** streams — and send them to your local Neon Sync server with one click.

## Install (30 seconds)
1. Start Neon Sync locally:
   ```bash
   ./scripts/run-local.sh
   ```
2. Open `chrome://extensions` (or `brave://extensions` / `edge://extensions`).
3. Enable **Developer mode** (top-right toggle).
4. Click **Load unpacked** and select this `browser-extension/` folder.
5. Pin **Neon Sync — Video Companion** to your toolbar.

## Usage
- Browse normally and press Play on any non-DRM video.
- The toolbar badge lights up with the number of detected video/audio streams on the tab.
- Click the icon, pick Quality / Format, and click **Download** — Neon Sync downloads it using the exact browser headers (`Referer`, `Origin`, `Cookie`, `User-Agent`) in memory without saving session credentials to disk.
- If your local Neon Sync uses Basic Auth (configured in `.env`), click the gear icon (`⚙`) once to save your local username and password.
- For live `<canvas>` / WebRTC streams with no downloadable stream URL, use **Record Playing Video (Live Fallback)**.

## DRM Policy
Neon Sync strictly skips DRM-protected streaming platforms (Netflix, Prime Video, Disney+, Hulu, Max, Apple TV+, etc.) and any webpage requesting EME DRM (`requestMediaKeySystemAccess`).
