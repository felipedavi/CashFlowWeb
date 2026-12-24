param(
    [ValidateSet("run", "start", "stop", "status")]
    [string]$Action = "run",
    [int]$Port = 8765,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$stateFile = Join-Path $root ".server.state.json"

function Get-ServerState {
    if (-not (Test-Path -LiteralPath $stateFile)) { return $null }
    try {
        $raw = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8
        return $raw | ConvertFrom-Json
    } catch {
        return $null
    }
}

function Test-ServerOnline {
    param([string]$Url)
    if ([string]::IsNullOrWhiteSpace($Url)) { return $false }
    try {
        $healthUrl = $Url.TrimEnd('/') + "/api/health"
        $resp = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2
        return ($resp.StatusCode -eq 200)
    } catch {
        return $false
    }
}

function Stop-RunningServer {
    $state = Get-ServerState
    $stopped = $false

    if ($state -and $state.url) {
        try {
            $shutdownUrl = $state.url.TrimEnd('/') + "/api/shutdown"
            Invoke-WebRequest -Uri $shutdownUrl -Method Post -UseBasicParsing -TimeoutSec 2 | Out-Null
            Start-Sleep -Milliseconds 300
            $stopped = $true
        } catch {}
    }

    if ($state -and $state.pid) {
        try {
            $proc = Get-Process -Id ([int]$state.pid) -ErrorAction SilentlyContinue
            if ($proc) {
                Stop-Process -Id $proc.Id -Force -ErrorAction SilentlyContinue
                $stopped = $true
            }
        } catch {}
    }

    if (Test-Path -LiteralPath $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    }

    return $stopped
}

# ===== Acoes de controle: start / stop / status =====

if ($Action -eq "status") {
    $state = Get-ServerState
    if ($state -and (Test-ServerOnline -Url $state.url)) {
        Write-Host "Servidor CashFlow Web ONLINE em $($state.url) (PID $($state.pid))" -ForegroundColor Green
        exit 0
    } else {
        Write-Host "Servidor CashFlow Web OFFLINE." -ForegroundColor Yellow
        exit 1
    }
}

if ($Action -eq "stop") {
    $state = Get-ServerState
    $wasRunning = Stop-RunningServer
    if ($wasRunning) {
        Write-Host "Servidor CashFlow Web desligado com sucesso." -ForegroundColor Green
    } else {
        Write-Host "O servidor CashFlow Web ja estava desligado." -ForegroundColor Yellow
    }
    exit 0
}

if ($Action -eq "start") {
    $existing = Get-ServerState
    if ($existing -and (Test-ServerOnline -Url $existing.url)) {
        Write-Host "Servidor ja esta online em $($existing.url)" -ForegroundColor Green
        if (-not $NoBrowser) {
            Start-Process $existing.url
        }
        exit 0
    }

    if (Test-Path -LiteralPath $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    }

    $argList = @(
        "-NoProfile",
        "-ExecutionPolicy", "Bypass",
        "-File", "`"$PSCommandPath`"",
        "-Action", "run",
        "-Port", "$Port",
        "-NoBrowser"
    )
    Start-Process -FilePath "powershell.exe" -ArgumentList $argList -WindowStyle Hidden

    $readyState = $null
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 200
        $st = Get-ServerState
        if ($st -and (Test-ServerOnline -Url $st.url)) {
            $readyState = $st
            break
        }
    }

    if (-not $readyState) {
        Write-Error "Nao foi possivel iniciar o servidor local."
        exit 1
    }

    Write-Host "Servidor CashFlow Web iniciado em $($readyState.url) (PID $($readyState.pid))" -ForegroundColor Green
    if (-not $NoBrowser) {
        Start-Process $readyState.url
    }
    exit 0
}

# ===== Acao padrao: run (executa o servidor HTTP local) =====

$mimeTypes = @{
    ".html" = "text/html; charset=utf-8"
    ".css"  = "text/css; charset=utf-8"
    ".js"   = "application/javascript; charset=utf-8"
    ".mjs"  = "application/javascript; charset=utf-8"
    ".json" = "application/json; charset=utf-8"
    ".wasm" = "application/wasm"
    ".svg"  = "image/svg+xml"
    ".png"  = "image/png"
    ".jpg"  = "image/jpeg"
    ".ico"  = "image/x-icon"
    ".csv"  = "text/csv; charset=utf-8"
    ".db"   = "application/x-sqlite3"
}

$listener = $null
$boundPort = $Port
for ($p = $Port; $p -lt ($Port + 20); $p++) {
    $tryListener = New-Object System.Net.HttpListener
    $tryListener.Prefixes.Add("http://127.0.0.1:$p/")
    try {
        $tryListener.Start()
        $listener = $tryListener
        $boundPort = $p
        break
    } catch {
        $tryListener.Close()
    }
}

if (-not $listener) {
    Write-Error "Nao foi possivel iniciar o servidor local nas portas $Port-$($Port + 19)."
    exit 1
}

$url = "http://127.0.0.1:$boundPort/"
$stateObj = @{
    pid       = $PID
    port      = $boundPort
    url       = $url
    startedAt = (Get-Date).ToString("o")
}
$stateObj | ConvertTo-Json | Set-Content -LiteralPath $stateFile -Encoding UTF8

Write-Host ""
Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host "  Fluxo de Caixa do MEI - Cliente Web Local" -ForegroundColor White
Write-Host "  URL: $url" -ForegroundColor Green
Write-Host "  PID: $PID" -ForegroundColor Gray
Write-Host "  Para encerrar: clique em 'Desligar' na tela ou rode Parar CashFlow Web.bat" -ForegroundColor Yellow
Write-Host "=========================================================" -ForegroundColor Cyan
Write-Host ""

if (-not $NoBrowser) {
    Start-Process $url
}

$shouldStop = $false

try {
    while ($listener.IsListening -and -not $shouldStop) {
        $context = $listener.GetContext()
        $req = $context.Request
        $res = $context.Response

        try {
            $rawPath = [System.Uri]::UnescapeDataString($req.Url.AbsolutePath)

            # Endpoints locais de controle do servidor
            if ($rawPath -eq "/api/health") {
                $payload = (@{ status = "online"; port = $boundPort; pid = $PID } | ConvertTo-Json -Compress)
                $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
                $res.StatusCode = 200
                $res.ContentType = "application/json; charset=utf-8"
                $res.Headers.Add("Cache-Control", "no-store")
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
                continue
            }

            if ($rawPath -eq "/api/shutdown" -and $req.HttpMethod -eq "POST") {
                $payload = '{"status":"stopping"}'
                $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
                $res.StatusCode = 200
                $res.ContentType = "application/json; charset=utf-8"
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
                $shouldStop = $true
                continue
            }

            if ($rawPath -eq "/" -or [string]::IsNullOrWhiteSpace($rawPath)) {
                $rawPath = "/index.html"
            }

            $relPath = $rawPath.TrimStart('/').Replace('/', [System.IO.Path]::DirectorySeparatorChar)
            $fullPath = [System.IO.Path]::GetFullPath((Join-Path $root $relPath))

            if (-not $fullPath.StartsWith($root, [System.StringComparison]::OrdinalIgnoreCase)) {
                $res.StatusCode = 403
                $res.Close()
                continue
            }

            if (Test-Path -LiteralPath $fullPath -PathType Leaf) {
                $ext = [System.IO.Path]::GetExtension($fullPath).ToLowerInvariant()
                $contentType = if ($mimeTypes.ContainsKey($ext)) { $mimeTypes[$ext] } else { "application/octet-stream" }
                $bytes = [System.IO.File]::ReadAllBytes($fullPath)

                $res.StatusCode = 200
                $res.ContentType = $contentType
                $res.Headers.Add("Cache-Control", "no-cache")
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
            } else {
                $res.StatusCode = 404
                $msg = [System.Text.Encoding]::UTF8.GetBytes("404 - Arquivo nao encontrado")
                $res.ContentType = "text/plain; charset=utf-8"
                $res.ContentLength64 = $msg.Length
                $res.OutputStream.Write($msg, 0, $msg.Length)
            }
        } catch {
            try { $res.StatusCode = 500 } catch {}
        } finally {
            try { $res.OutputStream.Close() } catch {}
        }
    }
} finally {
    try { $listener.Stop() } catch {}
    try { $listener.Close() } catch {}
    if (Test-Path -LiteralPath $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    }
}
