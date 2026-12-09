"""Timestamps mot à mot des phrases d'un niveau, avec Whisper (faster-whisper).

Entrée : align_words.py <audio> <lignes.json>
  lignes.json : { "language": "fr", "lines": [{ "index": 0, "start": 12.3, "end": 15.8, "text": "..." }] }
Sortie (stdout, JSON) : { "lines": [{ "index": 0, "words": [{ "word": "...", "start": 12.4, "end": 12.9 }] }] }

Chaque phrase est transcrite isolément (avec ses paroles connues comme amorce) : Whisper ne peut pas
dériver sur le reste du morceau et ses mots tombent dans la fenêtre de la phrase. Le rapprochement avec
les paroles exactes se fait ensuite côté appli (src/wordAlign.mjs).
"""

from __future__ import annotations

import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")

cuda_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".tools", "cuda12")
if os.path.isdir(cuda_dir):
    os.add_dll_directory(cuda_dir)
    os.environ["PATH"] = f"{cuda_dir}{os.pathsep}{os.environ.get('PATH', '')}"

from faster_whisper import WhisperModel, decode_audio

SAMPLE_RATE = 16000
PAD = 0.35  # secondes autour de la phrase : tolère un calage de ligne approximatif


def load_model() -> WhisperModel:
    name = os.environ.get("LOCAL_WHISPER_MODEL", "large-v3")
    try:
        return WhisperModel(name, device="cuda", compute_type="int8_float16")
    except Exception:  # pas de GPU / DLL CUDA absentes : plus lent mais fonctionnel
        return WhisperModel(name, device="cpu", compute_type="int8")


def main() -> None:
    if len(sys.argv) != 3:
        raise SystemExit("Usage: align_words.py <audio> <lignes.json>")
    with open(sys.argv[2], encoding="utf-8") as handle:
        job = json.load(handle)
    language = job.get("language") or None
    audio = decode_audio(sys.argv[1], sampling_rate=SAMPLE_RATE)
    total = len(audio) / SAMPLE_RATE
    model = load_model()

    result = []
    for line in job["lines"]:
        start = max(0.0, line["start"] - PAD)
        end = min(total, line["end"] + PAD)
        words = []
        if end - start >= 0.3:
            clip = audio[int(start * SAMPLE_RATE):int(end * SAMPLE_RATE)]
            segments, _info = model.transcribe(
                clip,
                language=language,
                beam_size=5,
                temperature=0,
                word_timestamps=True,
                condition_on_previous_text=False,
                initial_prompt=line["text"][:400],
                vad_filter=False,
            )
            for segment in segments:
                for word in segment.words or []:
                    words.append({"word": word.word.strip(), "start": round(start + word.start, 3), "end": round(start + word.end, 3)})
        result.append({"index": line["index"], "words": words})
        print(f"{line['index']}", file=sys.stderr, flush=True)

    print(json.dumps({"lines": result}, ensure_ascii=False))


if __name__ == "__main__":
    main()
