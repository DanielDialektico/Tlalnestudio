param(
  [switch]$Tauri
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# Ensure user-space tools are on PATH
$extraPaths = @(
  "$env:LOCALAPPDATA\Programs\nodejs",
  "$env:LOCALAPPDATA\Programs\ffmpeg\bin",
  "$env:USERPROFILE\.cargo\bin"
)
foreach ($p in $extraPaths) {
  if ((Test-Path $p) -and ($env:Path -notlike "*$p*")) {
    $env:Path = "$p;$env:Path"
  }
}

Write-Host "Iniciando Tlalnestudio Worker (http://127.0.0.1:8765)..." -ForegroundColor Cyan
$workerProc = Start-Process -FilePath 'uv' `
  -ArgumentList @('run','--directory',"$root\services\media-ai-worker",'uvicorn','tlalne_worker.main:app','--host','127.0.0.1','--port','8765') `
  -PassThru -NoNewWindow

try {
  Start-Sleep -Seconds 2
  if ($Tauri) {
    Write-Host "Iniciando Tlalnestudio Desktop (Tauri 2)..." -ForegroundColor Green
    & pnpm --dir "$root\apps\desktop" tauri:dev
  } else {
    Write-Host "Iniciando Tlalnestudio Web Dev (http://localhost:1420)..." -ForegroundColor Green
    & pnpm --dir "$root\apps\desktop" dev
  }
} finally {
  if ($workerProc -and -not $workerProc.HasExited) {
    Write-Host "Deteniendo worker..." -ForegroundColor Yellow
    Stop-Process -Id $workerProc.Id -Force -ErrorAction SilentlyContinue
  }
}
