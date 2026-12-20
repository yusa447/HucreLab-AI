#!/usr/bin/env bash
set -euo pipefail

VENV_DIR="${CELLVIT_VENV_DIR:-$HOME/.venvs/hucrelab-cellvit}"
PY_BIN="$VENV_DIR/bin/python"

check_venv() {
  local py="$1"
  [ -x "$py" ] || return 1
  "$py" -c "import torch, torchvision, cellvit, cv2, scipy, skimage, PIL; from cellvit.inference.inference import CellViTInference; assert torch.cuda.is_available(), 'CUDA not available'" >/dev/null 2>&1
}

if check_venv "$PY_BIN"; then
  VER="$("$PY_BIN" -c "import sys, torch, cellvit; from importlib.metadata import version; print(f'py={sys.version.split()[0]} torch={torch.__version__} cuda={torch.cuda.is_available()} cellvit={version(\"cellvit\")}')")"
  echo "[OK] Mevcut CellViT WSL ortami dogrulandi: $VER"
  echo "CELLVIT_WSL_PYTHON=$PY_BIN"
  exit 0
fi

echo "[..] CellViT WSL sanal ortami olusturuluyor: $VENV_DIR"
if ! command -v python3 >/dev/null 2>&1; then
  echo "[HATA] WSL icinde python3 bulunamadi. Ubuntu uzerinde 'sudo apt update && sudo apt install -y python3 python3-venv python3-pip' calistirin." >&2
  exit 1
fi

if ! python3 -m venv --help >/dev/null 2>&1; then
  echo "[HATA] Ubuntu python3-venv paketi eksik. 'sudo apt update && sudo apt install -y python3-venv' calistirin." >&2
  exit 1
fi

if ! command -v nvidia-smi >/dev/null 2>&1; then
  echo "[HATA] WSL icinde NVIDIA CUDA (nvidia-smi) bulunamadi. Windows NVIDIA surucusunun WSL2 CUDA desteklediginden emin olun." >&2
  exit 1
fi

mkdir -p "$(dirname "$VENV_DIR")"
if [ ! -x "$PY_BIN" ]; then
  python3 -m venv "$VENV_DIR"
fi

"$PY_BIN" -m pip install --upgrade pip >/dev/null
echo "[..] PyTorch CUDA 12.1 kuruluyor (kaynak: https://download.pytorch.org/whl/cu121)"
"$PY_BIN" -m pip install "torch==2.2.2" "torchvision==0.17.2" --index-url https://download.pytorch.org/whl/cu121
echo "[..] CellViT 1.0.9 ve bilimsel paketler kuruluyor (kaynak: PyPI)"
"$PY_BIN" -m pip install "cellvit==1.0.9" "numpy==1.26.4" scipy scikit-image opencv-python-headless pillow einops

if ! "$PY_BIN" -c "import torch; assert torch.cuda.is_available()" >/dev/null 2>&1; then
  echo "[HATA] CellViT paketleri kuruldu ancak WSL icinde CUDA kullanilamiyor (torch.cuda.is_available() == False)." >&2
  exit 1
fi

check_venv "$PY_BIN"
VER="$("$PY_BIN" -c "import sys, torch, cellvit; from importlib.metadata import version; print(f'py={sys.version.split()[0]} torch={torch.__version__} cuda={torch.cuda.is_available()} cellvit={version(\"cellvit\")}')")"
echo "[OK] CellViT WSL ortami kuruldu ve CUDA dogrulandi: $VER"
echo "CELLVIT_WSL_PYTHON=$PY_BIN"
