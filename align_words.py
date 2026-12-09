"""Timestamps mot à mot des phrases d'un niveau, avec Whisper (faster-whisper).

Entrée : align_words.py <audio> <lignes.json>
  lignes.json : { "language": "fr", "lines": [{ "index": 0, "start": 12.3, "end": 15.8, "text": "..." }] }
Sortie (stdout, JSON) : { "lines": [{ "index": 0, "words": [{ "word": "...", "start": 12.4, "end": 12.9 }] }] }

Deux moteurs (ALIGN_ENGINE = auto | whisperx | faster-whisper, défaut auto) :
- WhisperX, s'il est installé : alignement forcé (wav2vec2) des paroles CONNUES sur l'audio, phrase par
  phrase ; pas de transcription, donc pas de mots inventés, et des débuts/fins de mots plus précis.
- faster-whisper sinon : chaque phrase est transcrite isolément (avec ses paroles comme amorce), pour
  que Whisper ne dérive pas sur le reste du morceau.
Le rapprochement avec les paroles exactes se fait ensuite côté appli (src/wordAlign.mjs).
"""

from __future__ import annotations

import contextlib
import json
import os
import sys

sys.stdout.reconfigure(encoding="utf-8")

cuda_dir = os.path.join(os.path.dirname(os.path.abspath(__file__)), ".tools", "cuda12")
if os.path.isdir(cuda_dir):
    os.add_dll_directory(cuda_dir)
    os.environ["PATH"] = f"{cuda_dir}{os.pathsep}{os.environ.get('PATH', '')}"

SAMPLE_RATE = 16000
PAD = 0.35  # secondes autour de la phrase : tolère un calage de ligne approximatif


def align_whisperx(audio_path: str, job: dict) -> list | None:
    """Alignement forcé des paroles connues ; None si WhisperX n'est pas installé (repli faster-whisper)."""
    try:
        import torch
        import whisperx
    except ImportError:
        return None
    device = "cuda" if torch.cuda.is_available() else "cpu"
    audio = whisperx.load_audio(audio_path)
    total = len(audio) / SAMPLE_RATE
    language = job.get("language") or "fr"
    # WhisperX écrit ses messages sur stdout : on les renvoie sur stderr pour garder un JSON propre.
    with contextlib.redirect_stdout(sys.stderr):
        model, metadata = whisperx.load_align_model(language_code=language, device=device)
    by_index = {}
    # Une ligne par appel : WhisperX redécoupe un segment en phrases, on ne peut pas se fier à l'ordre.
    for line in job["lines"]:
        start = max(0.0, line["start"] - PAD)
        end = min(total, line["end"] + PAD)
        if end - start < 0.3 or not line["text"].strip():
            continue
        with contextlib.redirect_stdout(sys.stderr):
            aligned = whisperx.align([{"start": start, "end": end, "text": line["text"]}], model, metadata, audio, device,
                                     return_char_alignments=False)
        # Certains mots (chiffres, symboles) n'ont pas d'horaire : ils sont ignorés.
        by_index[line["index"]] = [
            {"word": w["word"].strip(), "start": round(w["start"], 3), "end": round(w["end"], 3)}
            for segment in aligned.get("segments", []) for w in segment.get("words", [])
            if "start" in w and "end" in w and w.get("word", "").strip()
        ]
        print(f"{line['index']}", file=sys.stderr, flush=True)
    return [{"index": line["index"], "words": by_index.get(line["index"], [])} for line in job["lines"]]


def load_model():
    from faster_whisper import WhisperModel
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
    engine = os.environ.get("ALIGN_ENGINE", "auto").lower()
    if engine in ("auto", "whisperx"):
        try:
            result = align_whisperx(sys.argv[1], job)
        except Exception as error:  # langue sans modèle wav2vec2, modèle non téléchargeable…
            if engine == "whisperx":
                raise
            print(f"WhisperX indisponible ({error}) : repli sur faster-whisper.", file=sys.stderr, flush=True)
            result = None
        if result is not None:
            print(json.dumps({"lines": result, "engine": "whisperx"}, ensure_ascii=False))
            return
        if engine == "whisperx":
            raise SystemExit("WhisperX n'est pas installé : lancez scripts/install-python-extras puis réessayez.")

    from faster_whisper import decode_audio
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

    print(json.dumps({"lines": result, "engine": "faster-whisper"}, ensure_ascii=False))


if __name__ == "__main__":
    main()
