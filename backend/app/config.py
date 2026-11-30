from pydantic_settings import BaseSettings

class Settings(BaseSettings):
    database_url: str = "postgresql://yukti:yukti_local_password@localhost:5432/yukti"
    shop_timezone: str = "Asia/Kolkata"
    frontend_origins: str = "http://localhost:3000"
    local_whisper_url: str = ""
    wispr_api_key: str = ""
    fallback_stt_api_key: str = ""
    llm_api_key: str = ""
    livekit_url: str = ""
    livekit_api_key: str = ""
    livekit_api_secret: str = ""
    audio_storage_dir: str = "./data/voice-clips"
    max_clip_seconds: int = 60
    max_upload_bytes: int = 10 * 1024 * 1024

settings = Settings()