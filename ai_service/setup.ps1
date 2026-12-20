param([ValidateSet('cuda','cpu')][string]$Device = 'cuda')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot
$root = Split-Path -Parent $PSScriptRoot

if (!(Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git bulunamadi. dinov3 bagimliligi icin Git kurulu olmalidir."
}

function Invoke-SafeCommand([string]$FilePath, [string]$Arguments, [int]$TimeoutMs = 10000) {
  $res = @{ ExitCode = -1; StdOut = ''; StdErr = ''; AccessDenied = $false; Error = $null }
  $psi = New-Object System.Diagnostics.ProcessStartInfo
  $psi.FileName = $FilePath
  $psi.Arguments = $Arguments
  $psi.UseShellExecute = $false
  $psi.RedirectStandardOutput = $true
  $psi.RedirectStandardError = $true
  $psi.CreateNoWindow = $true
  $proc = New-Object System.Diagnostics.Process
  $proc.StartInfo = $psi
  try {
    if (!$proc.Start()) {
      $res.Error = 'Surec baslatilamadi'
      return $res
    }
    $outTask = $proc.StandardOutput.ReadToEndAsync()
    $errTask = $proc.StandardError.ReadToEndAsync()
    if (!$proc.WaitForExit($TimeoutMs)) {
      try { $proc.Kill() } catch {}
      $res.Error = 'Zaman asimi'
      return $res
    }
    $res.ExitCode = $proc.ExitCode
    $res.StdOut = $outTask.Result
    $res.StdErr = $errTask.Result
    if ("$($res.StdOut)$($res.StdErr)" -match '(?i)Access is denied|Erişim engellendi|Erisim engellendi|permission denied|not authorized') {
      $res.AccessDenied = $true
    }
  } catch [System.ComponentModel.Win32Exception] {
    $res.Error = $_.Exception.Message
    if ($_.Exception.NativeErrorCode -in @(5, 1260)) { $res.AccessDenied = $true }
  } catch [System.UnauthorizedAccessException] {
    $res.Error = $_.Exception.Message
    $res.AccessDenied = $true
  } catch {
    $res.Error = $_.Exception.Message
  } finally {
    $proc.Dispose()
  }
  return $res
}

function Find-Python311 {
  $candidates = @()
  $pyLauncher = Get-Command py -ErrorAction SilentlyContinue
  if ($pyLauncher) { $candidates += @{ Cmd = $pyLauncher.Source; Args = '-3.11 --version'; ExecArgs = @('-3.11'); Label = 'py -3.11' } }
  $pyCmd = Get-Command python -ErrorAction SilentlyContinue
  if ($pyCmd) { $candidates += @{ Cmd = $pyCmd.Source; Args = '--version'; ExecArgs = @(); Label = 'python' } }
  $stdPaths = @()
  if ($env:LOCALAPPDATA) { $stdPaths += (Join-Path $env:LOCALAPPDATA 'Programs\Python\Python311\python.exe') }
  if ($env:ProgramFiles) { $stdPaths += (Join-Path $env:ProgramFiles 'Python311\python.exe') }
  $stdPaths += 'C:\Python311\python.exe'
  foreach ($venvCfg in @((Join-Path $PSScriptRoot '.venv-cuda\pyvenv.cfg'), (Join-Path $PSScriptRoot '.venv-cpu\pyvenv.cfg'))) {
    if (Test-Path -LiteralPath $venvCfg) {
      try {
        foreach ($line in [IO.File]::ReadAllLines($venvCfg, [Text.Encoding]::UTF8)) {
          if ($line -match '^\s*home\s*=\s*(.+)$') {
            $stdPaths += (Join-Path $matches[1].Trim() 'python.exe')
          }
        }
      } catch {}
    }
  }
  $seen = @{}
  foreach ($sp in $stdPaths) {
    if ($sp -and !$seen.ContainsKey($sp.ToLowerInvariant()) -and (Test-Path -LiteralPath $sp)) {
      $seen[$sp.ToLowerInvariant()] = $true
      $candidates += @{ Cmd = $sp; Args = '--version'; ExecArgs = @(); Label = $sp }
    }
  }
  $accessDeniedDetails = @()
  foreach ($c in $candidates) {
    $r = Invoke-SafeCommand -FilePath $c.Cmd -Arguments $c.Args
    $combined = ("$($r.StdOut) $($r.StdErr)").Trim()
    if ($r.ExitCode -eq 0 -and $combined -match 'Python\s+3\.11(\.\d+)?') {
      return @{ Found = $true; AccessDenied = $false; Cmd = $c.Cmd; Args = $c.ExecArgs; Version = $combined; Detail = $c.Label }
    }
    if ($r.AccessDenied) {
      $reason = if ($r.Error) { $r.Error } else { $combined }
      $accessDeniedDetails += "$($c.Label): $reason"
    }
  }
  if ($accessDeniedDetails.Count -gt 0) {
    return @{ Found = $false; AccessDenied = $true; Cmd = $null; Args = @(); Version = $null; Detail = ($accessDeniedDetails -join ' | ') }
  }
  return @{ Found = $false; AccessDenied = $false; Cmd = $null; Args = @(); Version = $null; Detail = 'Uyumlu Python 3.11 bulunamadi' }
}

$py311 = Find-Python311
if (!$py311.Found) {
  if ($py311.AccessDenied) {
    throw "Python 3.11 erisim engeli (sandbox/politika kisiti) nedeniyle calistirilamadi: $($py311.Detail). Normal Windows oturumunda tekrar deneyin."
  }
  throw "Python 3.11 bulunamadi. https://www.python.org/downloads/ adresinden Python 3.11 kurup tekrar deneyin."
}

$venv = ".venv-$Device"
$python = Join-Path $PSScriptRoot "$venv\Scripts\python.exe"
if (!(Test-Path -LiteralPath $python)) {
  & $py311.Cmd @($py311.Args) -m venv $venv
  if ($LASTEXITCODE -ne 0) { throw "Python 3.11 sanal ortami olusturulamadi: $venv" }
}

& $python -m pip install --upgrade "pip<26"
if ($LASTEXITCODE -ne 0) { Write-Host "[UYARI] pip guncellemesi atlandi, mevcut surumle devam ediliyor." }

$index = if ($Device -eq 'cuda') { 'https://download.pytorch.org/whl/cu128' } else { 'https://download.pytorch.org/whl/cpu' }

# RTX 3050 + Python 3.11 + CUDA 12.8 uzerinde dogrulanmis PyTorch surumleri sabitlenir.
Write-Host "[..] PyTorch ($Device) kuruluyor..."
& $python -m pip install "torch==2.11.0" "torchvision==0.26.0" --index-url $index
if ($LASTEXITCODE -ne 0) { throw "PyTorch ($Device) kurulumu basarisiz." }

Write-Host "[..] CellposeDINO ve FastAPI bagimliliklari kuruluyor..."
& $python -m pip install -r (Join-Path $PSScriptRoot 'requirements.txt') --upgrade-strategy only-if-needed
if ($LASTEXITCODE -ne 0) { throw "CellposeDINO / FastAPI kurulumu basarisiz." }

Write-Host "[..] CellViT (native Windows) bagimliliklari kuruluyor..."
& $python -m pip install -r (Join-Path $PSScriptRoot 'requirements-cellvit.txt') --upgrade-strategy only-if-needed
if ($LASTEXITCODE -ne 0) { throw "CellViT yardimci bagimlilik kurulumu basarisiz." }

# Resmi cellvit paketi ray/python-snappy/pathopatch/numpy<2 cekmeden kurulur (yalnizca CellViT256 yama cikarimi).
& $python -m pip install "cellvit==1.0.9" --no-deps
if ($LASTEXITCODE -ne 0) { throw "cellvit==1.0.9 kurulumu basarisiz." }

Write-Host "[..] Python ortami ve import dogrulamasi yapiliyor..."
$env:CELLPOSE_LOCAL_MODELS_PATH = Join-Path $root '.local\models\cellpose'
$env:CELLVIT_CACHE = Join-Path $root '.local\models\cellvit'
& $python -c @"
import sys
import torch, torchvision, cellpose, fastapi, uvicorn
import cv2, skimage, scipy, einops, numba, pandas, pyarrow
import cellvit.models.cell_segmentation.cellvit_256 as cv256
from cellvit.utils.tools import unflatten_dict
from importlib.metadata import version
print('python:', sys.version.split()[0], '| torch:', torch.__version__, '| torchvision:', torchvision.__version__, '| cellpose:', version('cellpose'), '| cellvit:', version('cellvit'), '| cuda:', torch.cuda.is_available())
assert ('$Device' != 'cuda') or torch.cuda.is_available(), 'CUDA beklenen sekilde etkin degil!'
"@
if ($LASTEXITCODE -ne 0) { throw "Python AI ortam dogrulamasi basarisiz." }
Write-Host "[OK] Python AI ortami ($Device) hazir: $python"
