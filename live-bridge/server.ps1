# Retzef Live AI - Windows built-in PowerShell bridge + secure snapshot publisher
# Requires Windows PowerShell 5.1 or PowerShell 7; no extra packages.
$ErrorActionPreference = 'Stop'
$obsUrl = if ($env:OBS_WEBSOCKET_URL) { $env:OBS_WEBSOCKET_URL } else { 'ws://127.0.0.1:4455' }
$obsPassword = $env:OBS_WEBSOCKET_PASSWORD
$sourceName = $env:OBS_SOURCE_NAME
$port = if ($env:RETZEF_LIVE_PORT) { [int]$env:RETZEF_LIVE_PORT } else { 8787 }
$liveApiUrl = if ($env:RETZEF_LIVE_API_URL) { $env:RETZEF_LIVE_API_URL } else { 'https://retzef-mcp.vercel.app/api/live' }
$liveToken = $env:RETZEF_LIVE_INGEST_TOKEN
if (-not $obsPassword) { throw 'Set OBS_WEBSOCKET_PASSWORD in this PowerShell window first.' }
if (-not $sourceName) { throw 'Set OBS_SOURCE_NAME to the exact OBS source name first.' }
if (-not $liveToken) { throw 'Set RETZEF_LIVE_INGEST_TOKEN in this PowerShell window first. Never share it.' }

function Get-Sha256Base64([string]$value) {
    $sha = [System.Security.Cryptography.SHA256]::Create()
    try { return [Convert]::ToBase64String($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($value))) }
    finally { $sha.Dispose() }
}
function Send-ObsJson($ws, $obj) {
    $bytes = [Text.Encoding]::UTF8.GetBytes(($obj | ConvertTo-Json -Depth 20 -Compress))
    $ws.SendAsync([ArraySegment[byte]]::new($bytes), [Net.WebSockets.WebSocketMessageType]::Text, $true, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
}
function Receive-ObsJson($ws) {
    $buffer = New-Object byte[] 65536
    $stream = New-Object IO.MemoryStream
    do {
        $part = $ws.ReceiveAsync([ArraySegment[byte]]::new($buffer), [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        if ($part.MessageType -eq [Net.WebSockets.WebSocketMessageType]::Close) { throw 'OBS WebSocket closed the connection.' }
        $stream.Write($buffer, 0, $part.Count)
    } while (-not $part.EndOfMessage)
    $json = [Text.Encoding]::UTF8.GetString($stream.ToArray())
    $stream.Dispose()
    return ($json | ConvertFrom-Json)
}
function Get-ObsScreenshot {
    $ws = [Net.WebSockets.ClientWebSocket]::new()
    try {
        $ws.ConnectAsync([Uri]$obsUrl, [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        $hello = Receive-ObsJson $ws
        if ($hello.op -ne 0) { throw 'Unexpected OBS handshake response.' }
        $identify = @{ op = 1; d = @{ rpcVersion = 1 } }
        if ($hello.d.authentication) {
            $secret = Get-Sha256Base64 ($obsPassword + $hello.d.authentication.salt)
            $identify.d.authentication = Get-Sha256Base64 ($secret + $hello.d.authentication.challenge)
        }
        Send-ObsJson $ws $identify
        $identified = Receive-ObsJson $ws
        if ($identified.op -ne 2) { throw 'OBS authentication failed. Check the OBS WebSocket password.' }
        Send-ObsJson $ws @{ op = 6; d = @{ requestType = 'GetSourceScreenshot'; requestId = [Guid]::NewGuid().ToString(); requestData = @{ sourceName = $sourceName; imageFormat = 'jpg'; imageWidth = 1280 } } }
        $response = Receive-ObsJson $ws
        if ($response.op -ne 7 -or -not $response.d.requestStatus.result) {
            $reason = if ($response.d.requestStatus.comment) { $response.d.requestStatus.comment } else { 'OBS did not return a screenshot.' }
            throw $reason
        }
        $data = $response.d.responseData.imageData -replace '^data:image/[^;]+;base64,', ''
        return [Convert]::FromBase64String($data)
    } finally {
        if ($ws.State -eq [Net.WebSockets.WebSocketState]::Open) {
            $ws.CloseAsync([Net.WebSockets.WebSocketCloseStatus]::NormalClosure, 'done', [Threading.CancellationToken]::None).GetAwaiter().GetResult()
        }
        $ws.Dispose()
    }
}
function Publish-ObsScreenshot {
    $jpeg = Get-ObsScreenshot
    if ($jpeg.Length -gt 1500000) { throw 'Screenshot is larger than the 1.5 MB relay limit.' }
    [void](Invoke-WebRequest -Uri $liveApiUrl -Method Post -Headers @{ Authorization = "Bearer $liveToken" } -ContentType 'image/jpeg' -Body $jpeg -TimeoutSec 15)
}
$tokenBytes = New-Object byte[] 32
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$rng.GetBytes($tokenBytes); $rng.Dispose()
$token = [Convert]::ToBase64String($tokenBytes).TrimEnd('=').Replace('+','-').Replace('/','_')
$listener = [Net.HttpListener]::new()
$listener.Prefixes.Add("http://127.0.0.1:$port/")
$listener.Start()
Write-Host "Retzef Live bridge: http://127.0.0.1:$port"
Write-Host 'Screen snapshots will be shared every 3 seconds while this window is open.'
Write-Host 'Do not share any access tokens. Stop sharing with Ctrl+C.'
$contextTask = $listener.GetContextAsync()
try {
    while ($listener.IsListening) {
        if ($contextTask.Wait(3000)) {
            $ctx = $contextTask.Result
            $contextTask = $listener.GetContextAsync()
            try {
                switch ($ctx.Request.Url.AbsolutePath) {
                    '/health' {
                        $body = [Text.Encoding]::UTF8.GetBytes('{"ok":true}')
                        $ctx.Response.StatusCode = 200; $ctx.Response.ContentType = 'application/json'
                    }
                    '/snapshot' {
                        if ($ctx.Request.Headers['Authorization'] -ne "Bearer $token") {
                            $body = [Text.Encoding]::UTF8.GetBytes('{"error":"unauthorized"}')
                            $ctx.Response.StatusCode = 401; $ctx.Response.ContentType = 'application/json'
                        } else {
                            $body = Get-ObsScreenshot
                            $ctx.Response.StatusCode = 200; $ctx.Response.ContentType = 'image/jpeg'
                        }
                    }
                    default {
                        $body = [Text.Encoding]::UTF8.GetBytes('{"error":"not found"}')
                        $ctx.Response.StatusCode = 404; $ctx.Response.ContentType = 'application/json'
                    }
                }
                $ctx.Response.OutputStream.Write($body, 0, $body.Length)
            } catch {
                Write-Warning $_.Exception.Message
                try {
                    $ctx.Response.StatusCode = 500
                    $body = [Text.Encoding]::UTF8.GetBytes('{"error":"snapshot failed"}')
                    $ctx.Response.ContentType = 'application/json'
                    $ctx.Response.OutputStream.Write($body, 0, $body.Length)
                } catch {}
            } finally { $ctx.Response.Close() }
        } else {
            try {
                Publish-ObsScreenshot
                Write-Host ("Screen shared: " + (Get-Date -Format 'HH:mm:ss'))
            } catch {
                Write-Warning ("Screen publish failed: " + $_.Exception.Message)
            }
        }
    }
} finally { $listener.Stop(); $listener.Close() }
