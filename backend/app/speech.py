import base64
import io
import logging
import struct
import subprocess
import tempfile
from pathlib import Path
import wave
import httpx
from fastapi import HTTPException
from app.config import settings

logger = logging.getLogger(__name__)


def _is_whisper_ready_wav(raw_bytes: bytes) -> bool:
    try:
        with wave.open(io.BytesIO(raw_bytes), "rb") as audio:
            return (
                audio.getcomptype() == "NONE"
                and audio.getnchannels() == 1
                and audio.getsampwidth() == 2
                and audio.getframerate() == 16000
            )
    except (EOFError, OSError, wave.Error):
        return False


def normalize_to_wav_16k(raw_bytes: bytes, suffix: str = ".webm") -> bytes:
    """Return Whisper-ready PCM WAV unchanged; convert other formats with ffmpeg."""
    if _is_whisper_ready_wav(raw_bytes):
        return raw_bytes

    with tempfile.TemporaryDirectory() as tmp:
        src = Path(tmp) / f"input{suffix}"
        dst = Path(tmp) / "output.wav"
        src.write_bytes(raw_bytes)
        cmd = [
            "ffmpeg", "-y", "-i", str(src), "-map", "0:a:0", "-vn",
            "-ar", "16000", "-ac", "1", "-c:a", "pcm_s16le", "-f", "wav", str(dst),
        ]
        try:
            proc = subprocess.run(
                cmd,
                stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL,
                timeout=30,
            )
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise HTTPException(
                status_code=503,
                detail="Audio conversion requires ffmpeg, which is not installed on this backend",
            ) from exc
        if proc.returncode != 0 or not dst.exists():
            raise HTTPException(
                status_code=415,
                detail="Audio clip could not be decoded. Ensure the recording is in a supported format (webm, wav, ogg, mp4).",
            )
        return dst.read_bytes()


def check_wav_duration_seconds(wav_bytes: bytes) -> float:
    """Validate normalized audio and return its duration in seconds."""
    if not wav_bytes:
        raise HTTPException(status_code=422, detail="The uploaded audio recording is empty. Please record again.")
    try:
        with wave.open(io.BytesIO(wav_bytes), "rb") as wf:
            frames = wf.getnframes()
            rate = wf.getframerate()
            if wf.getnchannels() != 1 or rate != 16000 or wf.getsampwidth() != 2:
                raise HTTPException(
                    status_code=422,
                    detail="Audio could not be normalized to 16 kHz mono PCM. Please record again.",
                )
            duration = frames / float(rate)
            if duration > settings.max_clip_seconds:
                raise HTTPException(
                    status_code=400,
                    detail=f"Audio clip exceeds {settings.max_clip_seconds}s maximum limit",
                )
            if duration < 0.25:
                raise HTTPException(
                    status_code=422,
                    detail="The audio recording is too short to contain speech. Please record for longer.",
                )
            samples = wf.readframes(frames)
    except HTTPException:
        raise
    except (EOFError, OSError, wave.Error) as exc:
        raise HTTPException(
            status_code=422,
            detail="The uploaded audio could not be read as a valid WAV recording.",
        ) from exc

    if len(samples) != frames * 2:
        raise HTTPException(status_code=422, detail="The normalized audio recording is incomplete.")
    peak_amplitude = 0
    clipped_samples = 0
    for (sample,) in struct.iter_unpack("<h", samples):
        peak_amplitude = max(peak_amplitude, abs(sample))
        if abs(sample) >= 32767:
            clipped_samples += 1
    if peak_amplitude <= 1:
        raise HTTPException(
            status_code=422,
            detail="The recording is silent or contains no audible microphone signal. Check your microphone and try again.",
        )
    if clipped_samples / frames >= 0.001:
        logger.warning(
            "Audio contains clipping: %d of %d samples are at full scale",
            clipped_samples,
            frames,
        )
    return round(duration, 2)


async def _wispr_transcribe(wav_bytes: bytes, dictionary: list[str]) -> tuple[str, str] | None:
    """
    Try WisprFlow transcription.
    Returns (transcript, detected_language) or None on failure.
    WisprFlow expects base64-encoded WAV audio with the `format` field set.
    Supports multilingual: English, Hindi, Telugu.
    """
    b64_audio = base64.b64encode(wav_bytes).decode("ascii")
    payload = {
        "audio": b64_audio,
        "format": "wav",                          # Required by WisprFlow API
        "language": ["en", "hi", "te"],           # English, Hindi, Telugu
        "context": {"dictionary_context": dictionary},
    }
    async with httpx.AsyncClient(timeout=25.0) as client:
        try:
            resp = await client.post(
                "https://platform-api.wisprflow.ai/api/v1/dash/api",
                headers={
                    "Authorization": f"Bearer {settings.wispr_api_key}",
                    "Content-Type": "application/json",
                },
                json=payload,
            )
            if resp.status_code == 200:
                data = resp.json()
                text = (data.get("text") or "").strip()
                lang = data.get("detected_language") or "mixed"
                if text:
                    return (text, lang)
                # Empty response — WisprFlow returned 200 but no text (silence)
                return ("", lang)
            # Non-200: log and fall through to fallback
            logger.warning(
                "WisprFlow returned HTTP %s: %s",
                resp.status_code,
                resp.text[:200],
            )
        except httpx.TimeoutException:
            logger.warning("WisprFlow request timed out; falling back to Whisper")
        except Exception as exc:
            logger.warning("WisprFlow request failed (%s); falling back", exc)
    return None


async def _whisper_transcribe(wav_bytes: bytes) -> tuple[str, str] | None:
    """
    Try OpenAI Whisper (fallback STT) for English/multilingual transcription.
    Returns (transcript, 'mixed') or None on failure.
    """
    async with httpx.AsyncClient(timeout=25.0) as client:
        try:
            resp = await client.post(
                "https://api.openai.com/v1/audio/transcriptions",
                headers={"Authorization": f"Bearer {settings.fallback_stt_api_key}"},
                data={"model": "whisper-1", "language": ""},   # auto-detect language
                files={"file": ("clip.wav", wav_bytes, "audio/wav")},
            )
            if resp.status_code == 200:
                text = (resp.json().get("text") or "").strip()
                return (text, "mixed")
            logger.warning(
                "Whisper fallback returned HTTP %s: %s",
                resp.status_code,
                resp.text[:200],
            )
        except httpx.TimeoutException:
            logger.warning("Whisper fallback request timed out")
        except Exception as exc:
            logger.warning("Whisper fallback request failed (%s)", exc)
    return None


async def _local_whisper_transcribe(
    wav_bytes: bytes,
    dictionary: list[str],
    language: str = "auto",
) -> tuple[str, str] | None:
    """
    Transcribe 16 kHz mono WAV audio using the local whisper.cpp HTTP server.
    Returns (transcript, detected_language) or None if the server is unavailable/errors.
    """
    base_url = settings.local_whisper_url.strip().rstrip("/")
    if not base_url:
        return None
    prompt = ", ".join(dictionary[:40]) if dictionary else ""
    async with httpx.AsyncClient(timeout=45.0) as client:
        try:
            resp = await client.post(
                f"{base_url}/inference",
                data={
                    "response_format": "json",
                    "temperature": "0.0",
                    "language": language,
                    "translate": "false",
                    "prompt": prompt,
                },
                files={"file": ("clip.wav", wav_bytes, "audio/wav")},
            )
            if resp.status_code == 200:
                data = resp.json()
                text = (data.get("text") or "").strip()
                lang = data.get("language") or "mixed"
                return (text, lang)
            logger.warning(
                "Local whisper.cpp returned HTTP %s: %s",
                resp.status_code,
                resp.text[:200],
            )
        except httpx.TimeoutException:
            logger.warning("Local whisper.cpp request timed out")
        except Exception as exc:
            logger.warning("Local whisper.cpp request failed (%s)", exc)
    return None


async def transcribe_audio(
    wav_bytes: bytes,
    dictionary: list[str],
    language: str = "auto",
) -> tuple[str, str, str]:
    """
    Transcribe audio to text.
    Returns (transcript, detected_language, provider_used).

    Provider chain:
      1. Local whisper.cpp HTTP server — if LOCAL_WHISPER_URL is set (keyless, offline-capable)
      2. WisprFlow — if WISPR_API_KEY is set
      3. OpenAI Whisper — if FALLBACK_STT_API_KEY is set
      4. key_not_set — no STT backend configured
    """
    # -- Primary (keyless): Local whisper.cpp --
    if settings.local_whisper_url.strip():
        result = await _local_whisper_transcribe(wav_bytes, dictionary, language)
        if result is not None:
            text, lang = result
            return (text, lang, "local_whisper")
        if not settings.wispr_api_key and not settings.fallback_stt_api_key:
            raise HTTPException(
                status_code=503,
                detail="Local Whisper STT server is starting up or unreachable. Please wait a moment and try again, or use a Voice Sample Clip.",
            )

    if not settings.wispr_api_key and not settings.fallback_stt_api_key:
        return ("", "unknown", "key_not_set")

    # -- Cloud Primary: WisprFlow --
    if settings.wispr_api_key:
        result = await _wispr_transcribe(wav_bytes, dictionary)
        if result is not None:
            text, lang = result
            if text:
                return (text, lang, "wispr_flow")
            # WisprFlow succeeded but returned empty (silence / very short clip)
            # Still mark it as wispr_flow so the UI doesn't warn about missing keys
            return ("", lang, "wispr_flow")

    # -- Fallback: OpenAI Whisper --
    if settings.fallback_stt_api_key:
        result = await _whisper_transcribe(wav_bytes)
        if result is not None:
            text, lang = result
            return (text, lang, "fallback_whisper")

    return ("", "unknown", "key_not_set")
