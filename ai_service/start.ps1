param([ValidateSet('cuda','cpu')][string]$Device = 'cuda')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot ".venv-$Device/Scripts/python.exe"
if (!(Test-Path $python)) { throw 'Once setup.ps1 calistirin.' }
$env:CELLPOSE_DEVICE = $Device
if (-not $env:CELLPOSE_LOCAL_MODELS_PATH) {
  $projectRoot = Split-Path -Parent $PSScriptRoot
  $env:CELLPOSE_LOCAL_MODELS_PATH = Join-Path $projectRoot '.local\models\cellpose'
}
& $python -m uvicorn main:app --host 127.0.0.1 --port 8001
