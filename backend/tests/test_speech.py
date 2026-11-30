import asyncio
import io
import logging
import math
import shutil
import struct
import wave

import pytest
from fastapi import HTTPException

from app.config import settings
from app.speech import check_wav_duration_seconds, normalize_to_wav_16k, transcribe_audio


def _wav_bytes(sample_rate: int, channels: int, duration: float, amplitude: int) -> bytes:
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(channels)
        wav.setsampwidth(2)
        wav.setframerate(sample_rate)
        frames = bytearray()
        frame_count = int(sample_rate * duration)
        for index in range(frame_count):
            value = int(amplitude * math.sin(2 * math.pi * 440 * index / sample_rate))
            for _ in range(channels):
                frames.extend(struct.pack("<h", value))
        wav.writeframes(frames)
    return output.getvalue()


def test_normalized_audio_is_16khz_mono_pcm():
    if not shutil.which("ffmpeg"):
        pytest.skip("ffmpeg is not installed")

    normalized = normalize_to_wav_16k(_wav_bytes(44100, 2, 0.5, 8000), ".wav")

    with wave.open(io.BytesIO(normalized), "rb") as wav:
        assert wav.getframerate() == 16000
        assert wav.getnchannels() == 1
        assert wav.getsampwidth() == 2
    assert check_wav_duration_seconds(normalized) == 0.5


def test_valid_whisper_wav_is_not_reencoded():
    source = _wav_bytes(16000, 1, 0.5, 8000)

    assert normalize_to_wav_16k(source, ".wav") == source


def test_silent_wav_is_rejected_with_actionable_error():
    silent_wav = _wav_bytes(16000, 1, 0.5, 0)

    with pytest.raises(HTTPException, match="silent") as error:
        check_wav_duration_seconds(silent_wav)

    assert error.value.status_code == 422


def test_empty_and_too_short_recordings_are_rejected():
    with pytest.raises(HTTPException, match="empty"):
        check_wav_duration_seconds(b"")

    with pytest.raises(HTTPException, match="too short"):
        check_wav_duration_seconds(_wav_bytes(16000, 1, 0.1, 8000))


def test_clipped_wav_is_reported_without_changing_duration(caplog):
    output = io.BytesIO()
    with wave.open(output, "wb") as wav:
        wav.setnchannels(1)
        wav.setsampwidth(2)
        wav.setframerate(16000)
        wav.writeframes(struct.pack("<h", 32767) * 8000)

    with caplog.at_level(logging.WARNING, logger="app.speech"):
        assert check_wav_duration_seconds(output.getvalue()) == 0.5

    assert "Audio contains clipping" in caplog.text


@pytest.mark.parametrize(
    ("language", "transcript"),
    [
        ("en", "Table 4 two idli"),
        ("hi", "टेबल 4 दो इडली"),
        ("te", "టేబుల్ 4కి రెండు ఇడ్లీలు"),
        ("te", "టేబుల్ 4కి two Idli"),
    ],
)
def test_local_whisper_receives_language_and_preserves_returned_script(
    monkeypatch, language, transcript
):
    monkeypatch.setattr(settings, "local_whisper_url", "http://whisper:8080")
    monkeypatch.setattr(settings, "wispr_api_key", "")
    monkeypatch.setattr(settings, "fallback_stt_api_key", "")
    request = {}

    class FakeResponse:
        status_code = 200
        text = ""

        def json(self):
            return {"text": transcript, "language": language}

    async def fake_post(self, url, **kwargs):
        request["url"] = url
        request.update(kwargs)
        return FakeResponse()

    monkeypatch.setattr("httpx.AsyncClient.post", fake_post)
    result = asyncio.run(transcribe_audio(b"wav data", [], language))

    assert result == (transcript, language, "local_whisper")
    assert request["url"] == "http://whisper:8080/inference"
    assert request["data"]["language"] == language
    assert request["data"]["translate"] == "false"
