# Retzef Live Bridge

A small, local-only bridge between OBS Studio and Retzef Live AI.

## Current milestone

- Runs on the user's computer and binds only to `127.0.0.1`.
- Connects to OBS WebSocket v5 (default `ws://127.0.0.1:4455`).
- Exposes `GET /health` and an authenticated `GET /snapshot`.
- Does not provide remote desktop control, keyboard/mouse input, or public hosting.
- Does not save screenshots to disk.

## Requirements

- Node.js 22 or newer (uses the built-in WebSocket client).
- OBS Studio with WebSocket Server enabled.
- Keep OBS WebSocket authentication enabled.

## Run on Windows PowerShell

From the repository root:

```powershell
$env:OBS_WEBSOCKET_URL = "ws://127.0.0.1:4455"
$env:OBS_WEBSOCKET_PASSWORD = "YOUR_LOCAL_OBS_PASSWORD"
$env:OBS_SOURCE_NAME = "Display Capture"
node live-bridge/server.mjs
```

The bridge prints a one-time local access token. Treat it like a password. Do not paste it into public chats or commit it to Git.

Check health:

```powershell
Invoke-RestMethod http://127.0.0.1:8787/health
```

Capture a snapshot (replace the token locally; do not share it):

```powershell
$headers = @{ Authorization = "Bearer YOUR_PRINTED_LOCAL_TOKEN" }
$result = Invoke-RestMethod http://127.0.0.1:8787/snapshot -Headers $headers
$result.capturedAt
```

The `imageData` field is a data URL containing the JPEG. The next milestone is a private phone chat UI and a secure, consent-based image relay. A single snapshot endpoint is not continuous live video.

## Safety and privacy

- The service listens on loopback only; do not change the host to `0.0.0.0`.
- Never disable OBS authentication.
- Keep the terminal open only while sharing is intended; close it to stop the bridge.
- Screenshots are returned in memory and are not written to disk.
- The bridge does not accept arbitrary OBS commands or control the desktop.
