# Installs Demucs (voice isolation) and WhisperX (word alignment) into .venv-local.
# About 3 GB to download (PyTorch). Restart the API afterwards.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$python = Join-Path $root '.venv-local\Scripts\python.exe'
if (-not (Test-Path $python)) { throw "Environnement Python introuvable : $python" }
& $python -m pip install -r (Join-Path $root 'requirements-extras.txt')
if ($LASTEXITCODE) { throw 'Installation de Demucs / WhisperX échouée.' }
# WhisperX pulls the CPU build of PyTorch from PyPI: with an NVIDIA GPU, swap in the CUDA build
# of the very same version.
if (Get-Command nvidia-smi -ErrorAction SilentlyContinue) {
  $torch = & $python -c "import torch; print(torch.__version__.split('+')[0])"
  $audio = & $python -c "import torchaudio; print(torchaudio.__version__.split('+')[0])"
  & $python -m pip install --force-reinstall --no-deps "torch==$torch" "torchaudio==$audio" --index-url https://download.pytorch.org/whl/cu128
  if ($LASTEXITCODE) { throw 'Installation de PyTorch CUDA échouée.' }
}
& $python -c "import torch, demucs, whisperx; print('OK - GPU :', torch.cuda.is_available())"
