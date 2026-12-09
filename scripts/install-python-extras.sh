#!/bin/sh
# Installs Demucs (voice isolation) and WhisperX (word alignment) into .venv-local.
# About 3 GB to download (PyTorch). Restart the API afterwards.
set -e
root=$(cd "$(dirname "$0")/.." && pwd)
python="$root/.venv-local/bin/python"
[ -x "$python" ] || { echo "Environnement Python introuvable : $python" >&2; exit 1; }
"$python" -m pip install -r "$root/requirements-extras.txt"
# On Linux the PyPI build of PyTorch already includes CUDA; macOS uses the CPU/Metal build.
"$python" -c "import torch, demucs, whisperx; print('OK - GPU :', torch.cuda.is_available())"
