import base64
import io
import subprocess
import tempfile
from pathlib import Path
import wave
import httpx
from fastapi import HTTPException
from app.config import settings

def normalize_to_wav_16k(raw_bytes: bytes, suffix: str = ".webm") -> bytes:
    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / f"input{suffix}"
        dst = Path(tmp) / "output.wav"
        src.write_bytes(raw_bytes)
        cmd = ["ffmpeg", "-y", "-i", str(src), "-ar", "16000", "-ac", "1", "-f", "wav", str(dst)]
        proc = subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        if proc.returncode != 0 or not dst.exists():
            return raw_bytes
        return dst.read_bytes()

def check_wav_duration_seconds(wav_bytes: bytes) -> float:
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            if rate > 0:
                duration = frames / float(rate)
                if duration > settings.max_clip_seconds:
                    raise HTTPException(
                        status_code=400,
                        detail=f"Audio clip exceeds {settings.max_clip_seconds}s maximum limit",
                    )
                return round(duration, 2)
    except HTTPException:
        raise
    except Exception:
        return 0.0
    return 0.0

async def transcribe_audio(wav_bytes: bytes, dictionary: list[str]) -> tuple[str, str, str]:
    """Returns (transcript, detected_language, provider_used)."""
    if not settings.wispr_api_key and not settings.fallback_stt_api_key:
        return ("", "unknown", "key_not_set")

    if settings.wispr_api_key:
        b64_audio = base64.b64encode(wav_bytes).decode("ascii")
        async with httpx.AsyncClient(timeout=20.0) as client:
            try:
                resp = await client.post(
                    "https://platform-api.wisprflow.ai/api/v1/dash/api",
                    headers={
                        "Authorization": f"Bearer {settings.wispr_api_key}",
                        "Content-Type": "application/json",
                    },
                    json={
                        "audio": b64_audio,
                        "language": ["en", "hi", "te"],
                        "context": {"dictionary_context": dictionary},
                    },
                )
                if resp.status_code == 200:
                    data = resp.json()
                    text = (data.get("text") or "").strip()
                    lang = data.get("detected_language") or "mixed"
                    if text:
                        return (text, lang, "wispr_flow")
            except Exception:
                pass

    if settings.fallback_stt_api_key:
        async with httpx.AsyncClient(timeout=20.0) as client:
            try:
                resp = await client.post(
                    "https://api.openai.com/v1/audio/transcriptions",
                    headers={"Authorization": f"Bearer {settings.fallback_stt_api_key}"},
                    data={"model": "whisper-1"},
                    files={"file": ("clip.wav", wav_bytes, "audio/wav")},
                )
                if resp.status_code == 200:
                    text = (resp.json().get("text") or "").strip()
                    return (text, "mixed", "fallback_whisper")
            except Exception:
                pass

    return ("", "unknown", "key_not_set")