param([ValidateSet('cuda','cpu')][string]$Device = 'cuda')
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

if (!(Get-Command git -ErrorAction SilentlyContinue)) {
  throw "Git bulunamadi. dinov3 bagimliligi icin Git kurulu olmalidir."
}
if (!(Get-Command py -ErrorAction SilentlyContinue)) {
  throw "Windows Python Launcher (py) bulunamadi. Python 3.11 kurun."
}

$venv = ".venv-$Device"
if (!(Test-Path "$venv/Scripts/python.exe")) {
  py -3.11 -m venv $venv
  if ($LASTEXITCODE -ne 0) { throw "Python 3.11 sanal ortam olusturulamadi." }
}
$python = Join-Path $PSScriptRoot "$venv/Scripts/python.exe"
$index = if ($Device -eq 'cuda') { 'https://download.pytorch.org/whl/cu128' } else { 'https://download.pytorch.org/whl/cpu' }

# RTX 3050 + Python 3.11 + CUDA 12.8 uzerinde dogrulanmis PyTorch surumleri sabitlenir.
& $python -m pip install "torch==2.11.0" "torchvision==0.26.0" --index-url $index
if ($LASTEXITCODE -ne 0) { throw "PyTorch kurulumu basarisiz." }

& $python -m pip install -r requirements.txt --upgrade-strategy only-if-needed
if ($LASTEXITCODE -ne 0) { throw "Model servisi kurulumu basarisiz." }

& $python -m pip check
& $python -c "import torch, torchvision, cellpose; from importlib.metadata import version; print('torch:', torch.__version__, '| torchvision:', torchvision.__version__, '| cellpose:', version('cellpose'), '| cuda:', torch.cuda.is_available()); assert ('$Device' != 'cuda') or torch.cuda.is_available(), 'CUDA beklenen sekilde etkin degil!'"
if ($LASTEXITCODE -ne 0) { throw "Ortam dogrulamasi basarisiz." }
