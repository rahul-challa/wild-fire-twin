# Wildfire Twin - Unified Pipeline Launcher
# Launches all required services in separate PowerShell windows.

$ErrorActionPreference = "Stop"
$repoRoot = Split-Path -Parent $PSCommandPath
$venvPython = Join-Path $repoRoot ".venv\Scripts\python.exe"
$dockerComposeFile = Join-Path $repoRoot "infra\docker-compose.yml"

function Require-Command($name) {
    if (-not (Get-Command $name -ErrorAction SilentlyContinue)) {
        throw "Missing required command: $name"
    }
}

function Launch-Component($title, $scriptRelativePath) {
    $scriptPath = Join-Path $repoRoot $scriptRelativePath
    Write-Host "Starting $title..."
    Start-Process powershell -ArgumentList @(
        "-NoExit",
        "-Command",
        "`$Host.UI.RawUI.WindowTitle='$title'; Set-Location '$repoRoot'; & '$venvPython' '$scriptPath'"
    )
}

Write-Host "=== Starting Wildfire Twin Pipeline ===" -ForegroundColor Cyan

Require-Command "docker"
if (-not (Test-Path $venvPython)) {
    throw "Virtualenv not found at .venv. Run: python -m venv .venv; .\.venv\Scripts\python -m pip install -r requirements.txt"
}

Write-Host "1. Starting Kafka via Docker Compose..."
docker compose -f $dockerComposeFile up -d

Write-Host "Waiting 10 seconds for Kafka to initialize..."
Start-Sleep -Seconds 10

Launch-Component "Alert Sink Consumer" "alert_sink\consumer.py"
Start-Sleep -Seconds 2

Launch-Component "Spark Spatial Engine" "spark_processor\spatial_engine.py"
Start-Sleep -Seconds 5

Write-Host "Starting Streamlit Dashboard..."
Start-Process powershell -ArgumentList @(
    "-NoExit",
    "-Command",
    "`$Host.UI.RawUI.WindowTitle='Streamlit Dashboard'; Set-Location '$repoRoot'; & '$venvPython' -m streamlit run dashboard/backend/app.py"
)

Write-Host "=== All services launched ===" -ForegroundColor Green
Write-Host "Tip: trigger sample events with .\.venv\Scripts\python scripts\simulate_fire.py"
