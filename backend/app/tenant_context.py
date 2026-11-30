from contextvars import ContextVar

request_user_id: ContextVar[str | None] = ContextVar("request_user_id", default=None)
request_user_email: ContextVar[str | None] = ContextVar("request_user_email", default=None)
request_shop_id: ContextVar[str | None] = ContextVar("request_shop_id", default=None)
request_invite_hash: ContextVar[str | None] = ContextVar("request_invite_hash", default=None)
request_session_hash: ContextVar[str | None] = ContextVar("request_session_hash", default=None)
request_maintenance: ContextVar[bool] = ContextVar("request_maintenance", default=False)