param(
    [ValidateSet("run", "start", "stop", "status")]
    [string]$Action = "run",
    [int]$Port = 8765,
    [switch]$NoBrowser
)

$ErrorActionPreference = "Stop"
$root = [System.IO.Path]::GetFullPath($PSScriptRoot)
$stateFile = Join-Path $root ".server.state.json"
$dataDir = Join-Path $root "data"
$dbFile = Join-Path $dataDir "cashflow.db"
$backupDbFile = Join-Path $dataDir "cashflow.backup.db"
$metaFile = Join-Path $dataDir "meta.json"

function Get-ServerState {
    if (-not (Test-Path -LiteralPath $stateFile)) { return $null }
    try {
        $raw = Get-Content -LiteralPath $stateFile -Raw -Encoding UTF8
        return $raw | ConvertFrom-Json
    } catch {
        return $null
    }
}

function Test-LocalPortOpen {
    param([int]$TestPort)
    $client = New-Object System.Net.Sockets.TcpClient
    try {
        $iar = $client.BeginConnect("127.0.0.1", $TestPort, $null, $null)
        $connected = $iar.AsyncWaitHandle.WaitOne(120, $false)
        if ($connected -and $client.Connected) {
            $client.EndConnect($iar)
            return $true
        }
        return $false
    } catch {
        return $false
    } finally {
        try { $client.Close() } catch {}
    }
}

function Get-HealthInfo {
    param([string]$Url)
    if ([string]::IsNullOrWhiteSpace($Url)) { return $null }
    try {
        $uri = [System.Uri]$Url
        if (-not (Test-LocalPortOpen -TestPort $uri.Port)) { return $null }
        $healthUrl = $Url.TrimEnd('/') + "/api/health"
        $resp = Invoke-WebRequest -Uri $healthUrl -UseBasicParsing -TimeoutSec 2
        if ($resp.StatusCode -eq 200) {
            return ($resp.Content | ConvertFrom-Json)
        }
    } catch {}
    return $null
}

function Find-RunningServerUrl {
    param([int]$PreferredPort = 8765)

    # 1. Testa sempre a porta principal primeiro (mesmo se .server.state.json estiver ausente)
    $primaryUrl = "http://127.0.0.1:$PreferredPort/"
    if (Get-HealthInfo -Url $primaryUrl) {
        return $primaryUrl
    }

    # 2. Testa a URL registrada no arquivo de estado
    $state = Get-ServerState
    if ($state -and $state.url -and (Get-HealthInfo -Url $state.url)) {
        return $state.url
    }

    # 3. Procura em portas alternativas proximas caso exista instancia ativa
    for ($p = $PreferredPort + 1; $p -lt ($PreferredPort + 10); $p++) {
        $tryUrl = "http://127.0.0.1:$p/"
        if (Get-HealthInfo -Url $tryUrl) {
            return $tryUrl
        }
    }

    return $null
}

function Stop-RunningServers {
    $stopped = $false

    # 1. Tenta desligamento gracioso via /api/shutdown na porta principal e alternativas
    for ($p = $Port; $p -lt ($Port + 10); $p++) {
        $tryUrl = "http://127.0.0.1:$p/"
        if (Get-HealthInfo -Url $tryUrl) {
            try {
                Invoke-WebRequest -Uri ($tryUrl + "api/shutdown") -Method Post -UseBasicParsing -TimeoutSec 2 | Out-Null
                $stopped = $true
            } catch {}
        }
    }

    if ($stopped) {
        Start-Sleep -Milliseconds 350
    }

    # 2. Garante encerramento de qualquer processo residual deste server.ps1
    try {
        $procs = Get-CimInstance Win32_Process -Filter "Name LIKE 'powershell%'" -ErrorAction SilentlyContinue |
            Where-Object {
                $_.ProcessId -ne $PID -and
                $_.CommandLine -and
                $_.CommandLine -like "*$PSCommandPath*" -and
                $_.CommandLine -like "*-Action run*"
            }
        foreach ($proc in $procs) {
            Stop-Process -Id $proc.ProcessId -Force -ErrorAction SilentlyContinue
            $stopped = $true
        }
    } catch {}

    if (Test-Path -LiteralPath $stateFile) {
        Remove-Item -LiteralPath $stateFile -Force -ErrorAction SilentlyContinue
    }

    return $stopped
}

# ===== Acoes de controle: start / stop / status =====

if ($Action -eq "status") {
    $runningUrl = Find-RunningServerUrl -PreferredPort $Port
    if ($runningUrl) {
        $info = Get-HealthInfo -Url $runningUrl
        Write-Host "Servidor CashFlow Web ONLINE em $runningUrl (PID $($info.pid))" -ForegroundColor Green
        exit 0
    } else {
        Write-Host "Servidor CashFlow Web OFFLINE." -ForegroundColor Yellow
        exit 1
    }
}

if ($Action -eq "stop") {
    $wasRunning = Stop-RunningServers
    if ($wasRunning) {
        Write-Host "Servidor CashFlow Web desligado com sucesso." -ForegroundColor Green
    } else {
        Write-Host "O servidor CashFlow Web ja estava desligado." -ForegroundColor Yellow
    }
    exit 0
}

if ($Action -eq "start") {
    $runningUrl = Find-RunningServerUrl -PreferredPort $Port
    if ($runningUrl) {
        Write-Host "Servidor ja esta online em $runningUrl" -ForegroundColor Green
        if (-not $NoBrowser) {
            Start-Process $runningUrl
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

    $readyUrl = $null
    for ($i = 0; $i -lt 30; $i++) {
        Start-Sleep -Milliseconds 200
        $found = Find-RunningServerUrl -PreferredPort $Port
        if ($found) {
            $readyUrl = $found
            break
        }
    }

    if (-not $readyUrl) {
        Write-Error "Nao foi possivel iniciar o servidor local."
        exit 1
    }

    $info = Get-HealthInfo -Url $readyUrl
    Write-Host "Servidor CashFlow Web iniciado em $readyUrl (PID $($info.pid))" -ForegroundColor Green
    if (-not $NoBrowser) {
        Start-Process $readyUrl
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
Write-Host "  Banco em disco: $dbFile" -ForegroundColor Gray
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

            # 1. Health check
            if ($rawPath -eq "/api/health") {
                $dbExists = Test-Path -LiteralPath $dbFile -PathType Leaf
                $backupExists = Test-Path -LiteralPath $backupDbFile -PathType Leaf
                $lastWrite = if ($dbExists) { (Get-Item -LiteralPath $dbFile).LastWriteTime.ToString("o") } else { $null }
                $payload = (@{
                    status          = "online"
                    port            = $boundPort
                    pid             = $PID
                    diskPersistence = $true
                    dbPath          = $dbFile
                    backupPath      = $backupDbFile
                    dbExists        = $dbExists
                    backupExists    = $backupExists
                    lastModified    = $lastWrite
                } | ConvertTo-Json -Compress)
                $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
                $res.StatusCode = 200
                $res.ContentType = "application/json; charset=utf-8"
                $res.Headers.Add("Cache-Control", "no-store")
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
                continue
            }

            # 1b. Abrir pasta data/ no Windows Explorer
            if ($rawPath -eq "/api/open-data-folder" -and $req.HttpMethod -eq "POST") {
                if (-not (Test-Path -LiteralPath $dataDir)) {
                    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
                }
                Start-Process -FilePath "explorer.exe" -ArgumentList "`"$dataDir`""
                $payload = (@{ status = "opened"; path = $dataDir } | ConvertTo-Json -Compress)
                $bytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
                $res.StatusCode = 200
                $res.ContentType = "application/json; charset=utf-8"
                $res.ContentLength64 = $bytes.Length
                $res.OutputStream.Write($bytes, 0, $bytes.Length)
                continue
            }

            # 2. Shutdown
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

            # 3. Persistencia do banco SQLite em disco (data/cashflow.db)
            if ($rawPath -eq "/api/db" -and $req.HttpMethod -eq "GET") {
                if (Test-Path -LiteralPath $dbFile -PathType Leaf) {
                    $bytes = [System.IO.File]::ReadAllBytes($dbFile)
                    $res.StatusCode = 200
                    $res.ContentType = "application/x-sqlite3"
                    $res.Headers.Add("Cache-Control", "no-store")
                    if (Test-Path -LiteralPath $metaFile -PathType Leaf) {
                        $metaRaw = Get-Content -LiteralPath $metaFile -Raw -Encoding UTF8
                        $metaB64 = [Convert]::ToBase64String([System.Text.Encoding]::UTF8.GetBytes($metaRaw))
                        $res.Headers.Add("X-CashFlow-Meta", $metaB64)
                    }
                    $res.ContentLength64 = $bytes.Length
                    $res.OutputStream.Write($bytes, 0, $bytes.Length)
                } else {
                    $res.StatusCode = 404
                    $res.Headers.Add("Cache-Control", "no-store")
                }
                continue
            }

            if ($rawPath -eq "/api/db" -and ($req.HttpMethod -eq "PUT" -or $req.HttpMethod -eq "POST")) {
                if (-not (Test-Path -LiteralPath $dataDir)) {
                    New-Item -ItemType Directory -Force -Path $dataDir | Out-Null
                }
                $ms = New-Object System.IO.MemoryStream
                $req.InputStream.CopyTo($ms)
                $bytes = $ms.ToArray()
                $ms.Dispose()

                if ($bytes.Length -lt 16) {
                    $res.StatusCode = 400
                    continue
                }

                # Mantem copia anterior de seguranca antes de sobrescrever
                if (Test-Path -LiteralPath $dbFile -PathType Leaf) {
                    try {
                        $prevLen = (Get-Item -LiteralPath $dbFile).Length
                        if ($prevLen -ge 16) {
                            Copy-Item -LiteralPath $dbFile -Destination $backupDbFile -Force
                        }
                    } catch {}
                }

                # Escrita atomica via arquivo temporario para evitar corrupcao
                $tmpDb = Join-Path $dataDir "cashflow.db.tmp"
                [System.IO.File]::WriteAllBytes($tmpDb, $bytes)
                Move-Item -LiteralPath $tmpDb -Destination $dbFile -Force

                $metaHeader = $req.Headers["X-CashFlow-Meta"]
                if (-not [string]::IsNullOrWhiteSpace($metaHeader)) {
                    try {
                        $metaJson = [System.Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($metaHeader))
                        [System.IO.File]::WriteAllText($metaFile, $metaJson, (New-Object System.Text.UTF8Encoding($false)))
                    } catch {}
                }

                $savedAt = (Get-Date).ToString("o")
                $payload = (@{
                    status     = "saved"
                    bytes      = $bytes.Length
                    dbPath     = $dbFile
                    backupPath = $backupDbFile
                    savedAt    = $savedAt
                } | ConvertTo-Json -Compress)
                $outBytes = [System.Text.Encoding]::UTF8.GetBytes($payload)
                $res.StatusCode = 200
                $res.ContentType = "application/json; charset=utf-8"
                $res.ContentLength64 = $outBytes.Length
                $res.OutputStream.Write($outBytes, 0, $outBytes.Length)
                continue
            }

            # 4. Arquivos estaticos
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
                $res.Headers.Add("Cache-Control", "no-store")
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
