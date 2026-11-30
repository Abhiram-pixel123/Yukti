#!/usr/bin/env python3
"""Compare Yukti's local whisper.cpp endpoint with a local SraVaani checkpoint."""

from __future__ import annotations

import argparse
import csv
import os
import sys
import threading
import time
import unicodedata
import wave
from dataclasses import dataclass
from pathlib import Path
from typing import Any


MODEL_SPEECH_TYPES = {
    "Telugu",
    "Hindi",
    "English",
    "Telugu-English",
    "Hindi-English",
}
LANGUAGES = {"en", "hi", "te", "auto"}
WHISPER_MODEL_LABEL = "whisper.cpp-base"
SRAVAANI_MODEL_LABEL = "SraVaani-1.0"
OUTPUT_FIELDS = [
    "audio_filename",
    "expected_transcript",
    "predicted_transcript",
    "language",
    "speech_type",
    "model",
    "loading_time_s",
    "inference_time_s",
    "peak_ram_mb",
    "notes",
]
REQUIRED_INPUT_FIELDS = {
    "audio_filename",
    "expected_transcript",
    "language",
    "speech_type",
}


@dataclass(frozen=True)
class ManifestRow:
    audio_filename: str
    audio_path: Path
    expected_transcript: str
    language: str
    speech_type: str
    notes: str


class PeakRssSampler:
    """Sample this process's resident set size while model work is running."""

    def __init__(self) -> None:
        try:
            import psutil
        except ImportError:
            self._process = None
        else:
            self._process = psutil.Process(os.getpid())
        self._stop = threading.Event()
        self._thread: threading.Thread | None = None
        self.peak_mb: float | None = None

    def _sample(self) -> None:
        if self._process is not None:
            rss_mb = self._process.memory_info().rss / (1024 * 1024)
            self.peak_mb = max(self.peak_mb or 0.0, rss_mb)

    def _sample_loop(self) -> None:
        while not self._stop.wait(0.05):
            self._sample()

    def __enter__(self) -> PeakRssSampler:
        self._sample()
        if self._process is not None:
            self._thread = threading.Thread(target=self._sample_loop, daemon=True)
            self._thread.start()
        return self

    def __exit__(self, *_: object) -> None:
        self._stop.set()
        if self._thread is not None:
            self._thread.join()
        self._sample()


def _validate_wav(path: Path) -> None:
    if path.suffix.lower() != ".wav":
        raise ValueError(f"{path}: expected a .wav file")
    try:
        with wave.open(str(path), "rb") as wav_file:
            if wav_file.getnframes() <= 0 or wav_file.getframerate() <= 0:
                raise ValueError(f"{path}: WAV has no audio frames or an invalid sample rate")
    except (EOFError, OSError, wave.Error) as exc:
        raise ValueError(f"{path}: could not read a valid WAV file ({exc})") from exc


def read_manifest(path: Path) -> list[ManifestRow]:
    if not path.is_file():
        raise ValueError(f"Manifest does not exist: {path}")

    with path.open("r", encoding="utf-8-sig", newline="") as manifest_file:
        reader = csv.DictReader(manifest_file)
        if reader.fieldnames is None:
            raise ValueError("Manifest is empty or has no CSV header")
        missing_fields = REQUIRED_INPUT_FIELDS.difference(reader.fieldnames)
        if missing_fields:
            raise ValueError(
                "Manifest is missing required columns: " + ", ".join(sorted(missing_fields))
            )

        rows: list[ManifestRow] = []
        for line_number, raw_row in enumerate(reader, start=2):
            audio_filename = (raw_row.get("audio_filename") or "").strip()
            expected_transcript = raw_row.get("expected_transcript") or ""
            language = (raw_row.get("language") or "").strip().lower()
            speech_type = (raw_row.get("speech_type") or "").strip()

            if not audio_filename:
                raise ValueError(f"Manifest line {line_number}: audio_filename is required")
            if not expected_transcript.strip():
                raise ValueError(f"Manifest line {line_number}: expected_transcript is required")
            if language not in LANGUAGES:
                raise ValueError(
                    f"Manifest line {line_number}: language must be one of "
                    + ", ".join(sorted(LANGUAGES))
                )
            if speech_type not in MODEL_SPEECH_TYPES:
                raise ValueError(
                    f"Manifest line {line_number}: unsupported speech_type "
                    f"{speech_type!r}; expected one of "
                    + ", ".join(sorted(MODEL_SPEECH_TYPES))
                )

            audio_path = Path(audio_filename)
            if not audio_path.is_absolute():
                audio_path = path.parent / audio_path
            audio_path = audio_path.resolve()
            if not audio_path.is_file():
                raise ValueError(f"Manifest line {line_number}: audio file not found: {audio_path}")
            try:
                _validate_wav(audio_path)
            except ValueError as exc:
                raise ValueError(f"Manifest line {line_number}: {exc}") from exc

            rows.append(
                ManifestRow(
                    audio_filename=audio_filename,
                    audio_path=audio_path,
                    expected_transcript=expected_transcript,
                    language=language,
                    speech_type=speech_type,
                    notes=(raw_row.get("notes") or "").strip(),
                )
            )

    if not rows:
        raise ValueError("Manifest contains no audio rows")
    return rows


def load_sravaani(model_dir: Path, token: str, torch_threads: int) -> tuple[Any, float]:
    if not model_dir.is_dir():
        raise ValueError(f"SraVaani local model directory does not exist: {model_dir}")

    try:
        import torch
        from transformers import AutoModel
    except ImportError as exc:
        raise RuntimeError(
            "SraVaani dependencies are missing. Install experiments/asr_benchmark/requirements.txt "
            "with the CPU-only PyTorch wheel."
        ) from exc

    torch.set_num_threads(torch_threads)
    started = time.perf_counter()
    model = AutoModel.from_pretrained(
        str(model_dir),
        trust_remote_code=True,
        token=token,
        local_files_only=True,
    )
    model = model.to("cpu").eval()
    return model, time.perf_counter() - started


def transcribe_sravaani(model: Any, audio_path: Path) -> str:
    hypotheses = model.transcribe([str(audio_path)], return_hypotheses=True)
    if not hypotheses:
        return ""
    hypothesis = hypotheses[0]
    if isinstance(hypothesis, str):
        return hypothesis
    if isinstance(hypothesis, dict) and "text" in hypothesis:
        return str(hypothesis["text"])
    text = getattr(hypothesis, "text", None)
    if text is None:
        raise TypeError("SraVaani returned a hypothesis without a text field")
    return str(text)


def transcribe_whisper(
    base_url: str,
    row: ManifestRow,
    timeout_seconds: float,
) -> str:
    try:
        import requests
    except ImportError as exc:
        raise RuntimeError("Install requests from requirements.txt to call local Whisper") from exc

    url = base_url.rstrip("/") + "/inference"
    with row.audio_path.open("rb") as wav_file:
        response = requests.post(
            url,
            data={
                "response_format": "json",
                "temperature": "0.0",
                "language": row.language,
                "translate": "false",
                "prompt": "",
            },
            files={"file": (row.audio_path.name, wav_file, "audio/wav")},
            timeout=timeout_seconds,
        )
    if response.status_code != 200:
        detail = response.text.replace("\r", " ").replace("\n", " ")[:240]
        raise RuntimeError(f"Whisper endpoint returned HTTP {response.status_code}: {detail}")
    try:
        payload = response.json()
    except ValueError as exc:
        raise RuntimeError("Whisper endpoint returned invalid JSON") from exc
    if not isinstance(payload, dict):
        raise RuntimeError("Whisper endpoint returned an unexpected JSON shape")
    return str(payload.get("text") or "").strip()


def _safe_error(exc: Exception, token: str | None) -> str:
    message = str(exc)
    if token:
        message = message.replace(token, "[REDACTED]")
    return f"{type(exc).__name__}: {message[:300]}"


def _append_note(existing: str, addition: str) -> str:
    return "; ".join(part for part in (existing.strip(), addition.strip()) if part)


def _result_row(
    row: ManifestRow,
    model_name: str,
    predicted: str,
    loading_time: str,
    inference_time: str,
    peak_ram: str,
    notes: str,
    failed: bool,
) -> dict[str, Any]:
    return {
        "audio_filename": row.audio_filename,
        "expected_transcript": row.expected_transcript,
        "predicted_transcript": predicted,
        "language": row.language,
        "speech_type": row.speech_type,
        "model": model_name,
        "loading_time_s": loading_time,
        "inference_time_s": inference_time,
        "peak_ram_mb": peak_ram,
        "notes": notes,
        "_failed": failed,
    }


def _normalized_words(text: str) -> list[str]:
    normalized = unicodedata.normalize("NFC", text).casefold()
    return normalized.split()


def _normalized_characters(text: str) -> list[str]:
    normalized = unicodedata.normalize("NFC", text).casefold()
    return list(" ".join(normalized.split()))


def _edit_distance(reference: list[str], hypothesis: list[str]) -> int:
    if len(reference) < len(hypothesis):
        reference, hypothesis = hypothesis, reference
    previous = list(range(len(hypothesis) + 1))
    for ref_index, ref_value in enumerate(reference, start=1):
        current = [ref_index]
        for hyp_index, hyp_value in enumerate(hypothesis, start=1):
            current.append(
                min(
                    current[-1] + 1,
                    previous[hyp_index] + 1,
                    previous[hyp_index - 1] + (ref_value != hyp_value),
                )
            )
        previous = current
    return previous[-1]


def _score_rows(rows: list[dict[str, Any]]) -> None:
    groups: dict[tuple[str, str], list[dict[str, Any]]] = {}
    for row in rows:
        groups.setdefault((row["model"], row["speech_type"]), []).append(row)

    print("\nTranscript quality (failed requests excluded from WER/CER):")
    for model_name, speech_type in sorted(groups):
        group = groups[(model_name, speech_type)]
        successful = [row for row in group if not row["_failed"]]
        if not successful:
            print(f"  {model_name} / {speech_type}: no successful transcriptions")
            continue

        word_errors = 0
        reference_words = 0
        char_errors = 0
        reference_chars = 0
        exact_matches = 0
        for row in successful:
            reference = row["expected_transcript"]
            hypothesis = row["predicted_transcript"]
            ref_words = _normalized_words(reference)
            hyp_words = _normalized_words(hypothesis)
            ref_chars = _normalized_characters(reference)
            hyp_chars = _normalized_characters(hypothesis)
            word_errors += _edit_distance(ref_words, hyp_words)
            reference_words += len(ref_words)
            char_errors += _edit_distance(ref_chars, hyp_chars)
            reference_chars += len(ref_chars)
            exact_matches += ref_words == hyp_words

        wer = word_errors / reference_words if reference_words else 0.0
        cer = char_errors / reference_chars if reference_chars else 0.0
        failures = len(group) - len(successful)
        print(
            f"  {model_name} / {speech_type}: "
            f"{len(successful)} clips, {failures} errors, "
            f"exact {exact_matches}/{len(successful)}, "
            f"WER {wer:.3%}, CER {cer:.3%}"
        )


def write_results(path: Path, rows: list[dict[str, Any]]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("w", encoding="utf-8-sig", newline="") as output_file:
        writer = csv.DictWriter(output_file, fieldnames=OUTPUT_FIELDS)
        writer.writeheader()
        for row in rows:
            writer.writerow({field: row.get(field, "") for field in OUTPUT_FIELDS})


def _warm_up(
    model_name: str,
    transcribe: Any,
    row: ManifestRow,
    token: str | None,
) -> None:
    try:
        transcribe(row)
    except Exception as exc:
        print(
            f"Warm-up failed for {model_name} on {row.audio_filename}: "
            f"{_safe_error(exc, token)}",
            file=sys.stderr,
        )


def run_benchmark(args: argparse.Namespace) -> int:
    manifest_path = Path(args.manifest).resolve()
    output_path = Path(args.output).resolve()
    if manifest_path == output_path:
        raise ValueError("Output CSV must be different from the input manifest")
    rows = read_manifest(manifest_path)

    token = os.environ.get("HF_TOKEN", "").strip()
    if not token:
        raise ValueError(
            "HF_TOKEN is not set. Accept the SraVaani model conditions and configure "
            "your local HF_TOKEN environment variable first."
        )

    sampler = PeakRssSampler()
    results: list[dict[str, Any]] = []
    with sampler:
        model, loading_seconds = load_sravaani(
            Path(args.sravaani_dir).resolve(),
            token,
            args.torch_threads,
        )
        print(f"Loaded SraVaani from local files in {loading_seconds:.3f}s")

        first_row = rows[0]
        _warm_up(
            WHISPER_MODEL_LABEL,
            lambda row: transcribe_whisper(args.whisper_url, row, args.timeout_seconds),
            first_row,
            token,
        )
        _warm_up(
            SRAVAANI_MODEL_LABEL,
            lambda row: transcribe_sravaani(model, row.audio_path),
            first_row,
            token,
        )

        for index, row in enumerate(rows, start=1):
            print(f"[{index}/{len(rows)}] {row.audio_filename}")
            try:
                started = time.perf_counter()
                whisper_text = transcribe_whisper(
                    args.whisper_url,
                    row,
                    args.timeout_seconds,
                )
                whisper_seconds = time.perf_counter() - started
                whisper_notes = _append_note(
                    row.notes,
                    "Whisper model load time and server RAM are not exposed by its HTTP endpoint",
                )
                results.append(
                    _result_row(
                        row,
                        WHISPER_MODEL_LABEL,
                        whisper_text,
                        "",
                        f"{whisper_seconds:.3f}",
                        "",
                        whisper_notes,
                        False,
                    )
                )
            except Exception as exc:
                results.append(
                    _result_row(
                        row,
                        WHISPER_MODEL_LABEL,
                        "",
                        "",
                        "",
                        "",
                        _append_note(row.notes, "ERROR: " + _safe_error(exc, token)),
                        True,
                    )
                )

            try:
                started = time.perf_counter()
                sravaani_text = transcribe_sravaani(model, row.audio_path)
                sravaani_seconds = time.perf_counter() - started
                results.append(
                    _result_row(
                        row,
                        SRAVAANI_MODEL_LABEL,
                        sravaani_text,
                        f"{loading_seconds:.3f}",
                        f"{sravaani_seconds:.3f}",
                        "",
                        row.notes,
                        False,
                    )
                )
            except Exception as exc:
                results.append(
                    _result_row(
                        row,
                        SRAVAANI_MODEL_LABEL,
                        "",
                        f"{loading_seconds:.3f}",
                        "",
                        "",
                        _append_note(row.notes, "ERROR: " + _safe_error(exc, token)),
                        True,
                    )
                )

    if sampler.peak_mb is not None:
        for result in results:
            if result["model"] == SRAVAANI_MODEL_LABEL:
                result["peak_ram_mb"] = f"{sampler.peak_mb:.1f}"
    else:
        for result in results:
            if result["model"] == SRAVAANI_MODEL_LABEL:
                result["notes"] = _append_note(
                    result["notes"],
                    "Peak RAM unavailable: install psutil",
                )

    write_results(output_path, results)
    print(f"\nWrote {len(results)} model results for {len(rows)} audio files to {output_path}")
    _score_rows(results)
    print(
        "\nWER/CER use NFC-normalized, case-folded Unicode text; "
        "WER splits on whitespace and CER counts Unicode code points."
    )
    return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        description=(
            "Run the same WAV manifest through Yukti's local Whisper endpoint and "
            "a locally downloaded SraVaani checkpoint."
        )
    )
    parser.add_argument("--manifest", required=True, help="Input CSV based on manifest_template.csv")
    parser.add_argument("--output", required=True, help="Results CSV path")
    parser.add_argument(
        "--sravaani-dir",
        required=True,
        help="Local model directory downloaded with the Hugging Face CLI",
    )
    parser.add_argument(
        "--whisper-url",
        default="http://127.0.0.1:8080",
        help="Base URL of Yukti's existing whisper.cpp service",
    )
    parser.add_argument("--timeout-seconds", type=float, default=180.0)
    parser.add_argument(
        "--torch-threads",
        type=int,
        default=4,
        help="CPU threads for PyTorch (default: 4, suitable as a starting point for i7-11370H)",
    )
    return parser


def main() -> int:
    parser = build_parser()
    args = parser.parse_args()
    if args.timeout_seconds <= 0:
        parser.error("--timeout-seconds must be greater than zero")
    if args.torch_threads <= 0:
        parser.error("--torch-threads must be greater than zero")
    try:
        return run_benchmark(args)
    except Exception as exc:
        token = os.environ.get("HF_TOKEN", "")
        print(f"ERROR: {_safe_error(exc, token)}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
