# Retzef Live Bridge

A local, view-only bridge between OBS Studio and the Retzef MCP server.

## What it does

- Connects to OBS WebSocket v5 on the user's computer.
- Captures a JPEG from the selected OBS source every 3 seconds.
- Sends snapshots over HTTPS to the authenticated `/api/live` endpoint.
- Stores only the latest snapshot in Upstash Redis with a 20-second expiry.
- Exposes a read-only MCP tool named `get_live_screen`.
- Does not provide remote desktop control, keyboard/mouse input, or arbitrary OBS commands.

## Required Vercel environment variables

The Vercel project must have these variables configured:

- `SERVER_KV_REST_API_URL` — Upstash REST URL.
- `SERVER_KV_REST_API_TOKEN` — Upstash write-capable REST token (keep secret).
- `RETZEF_LIVE_INGEST_TOKEN` — a new, randomly generated secret used only to authorize the PC bridge.

Do not use the read-only Redis token for writes. Never commit or share any secret values.

## Run on Windows

Set the OBS password, OBS source name, and the same ingest token that was configured in Vercel in the current PowerShell window:

```powershell
$env:OBS_WEBSOCKET_URL = "ws://127.0.0.1:4455"
$env:OBS_WEBSOCKET_PASSWORD = "YOUR_LOCAL_OBS_PASSWORD"
$env:OBS_SOURCE_NAME = "chatgpt"
$env:RETZEF_LIVE_INGEST_TOKEN = "YOUR_PRIVATE_INGEST_TOKEN"
powershell -ExecutionPolicy Bypass -File "$HOME\Downloads\server.ps1"
```

The script shares a snapshot every 3 seconds while it is running. Close it with Ctrl+C to stop sharing. The Redis key expires automatically after 20 seconds without a new snapshot.

## Privacy and safety

- OBS WebSocket stays on `127.0.0.1`; never expose port 4455 to the internet.
- Keep OBS authentication enabled.
- The bridge sends screen images only; it cannot control the PC.
- The relay keeps only the newest JPEG and expires it after 20 seconds.
- Start the bridge only when you intentionally want the screen shared.
