param([ValidateSet('cuda','cpu')][string]$Device = 'cuda')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$python = Join-Path $PSScriptRoot ".venv-$Device/Scripts/python.exe"
if (!(Test-Path $python)) { throw 'Once setup.ps1 calistirin.' }
$env:CELLPOSE_DEVICE = $Device
& $python -m uvicorn main:app --host 127.0.0.1 --port 8001
