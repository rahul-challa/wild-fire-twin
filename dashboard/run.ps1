# Run dashboard with frontend theme and styles. From repo root: .\dashboard\run.ps1
$repoRoot = Split-Path -Parent $PSScriptRoot
$venvPython = Join-Path $repoRoot ".venv\Scripts\python.exe"

if (Test-Path $venvPython) {
    Set-Location (Join-Path $PSScriptRoot "frontend")
    & $venvPython -m streamlit run ../backend/app.py
} else {
    Write-Error "Virtualenv not found at .venv. Run: python -m venv .venv; .\.venv\Scripts\python -m pip install -r requirements.txt"
}
