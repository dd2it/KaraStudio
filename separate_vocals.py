"""Sépare la voix de l'accompagnement (Demucs) pour le mode instrumental du karaoké.

Usage : separate_vocals.py <audio> <dossier_sortie>
Écrit <dossier_sortie>/instrumental.mp3 et <dossier_sortie>/vocals.mp3, puis affiche sur stdout :
  {"instrumental": "...", "vocals": "...", "model": "htdemucs", "device": "cuda"}
La progression de Demucs (barre tqdm, en %) part sur stderr.
Modèle : DEMUCS_MODEL (défaut htdemucs ; htdemucs_ft plus fin mais environ 4 fois plus lent).
Demucs lit l'audio avec ffmpeg s'il est installé, sinon avec torchaudio.
"""

from __future__ import annotations

import json
import os
import shutil
import sys

sys.stdout.reconfigure(encoding="utf-8")


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Usage: separate_vocals.py <audio> <dossier_sortie>")
    source, out_dir = sys.argv[1], sys.argv[2]
    try:
        import torch
        import demucs.separate
    except ImportError:
        raise SystemExit("Demucs n'est pas installé : lancez scripts/install-python-extras puis réessayez.")

    device = "cuda" if torch.cuda.is_available() else "cpu"
    model = os.environ.get("DEMUCS_MODEL", "htdemucs")
    work = os.path.join(out_dir, "demucs")
    demucs.separate.main([
        "--two-stems", "vocals", "--mp3", "--mp3-bitrate", "192",
        "-n", model, "-d", device, "-o", work, "--filename", "{stem}.{ext}", source,
    ])
    produced = os.path.join(work, model)
    if not all(os.path.exists(os.path.join(produced, name)) for name in ("no_vocals.mp3", "vocals.mp3")):
        raise SystemExit(f"Le modèle {model} n'a pas produit de piste voix : choisissez un modèle htdemucs.")
    paths = {
        "instrumental": os.path.join(out_dir, "instrumental.mp3"),
        "vocals": os.path.join(out_dir, "vocals.mp3"),
    }
    shutil.move(os.path.join(produced, "no_vocals.mp3"), paths["instrumental"])
    shutil.move(os.path.join(produced, "vocals.mp3"), paths["vocals"])
    shutil.rmtree(work, ignore_errors=True)
    print(json.dumps({**paths, "model": model, "device": device}, ensure_ascii=False))


if __name__ == "__main__":
    main()
