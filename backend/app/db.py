from contextlib import contextmanager
from psycopg_pool import ConnectionPool
from psycopg.rows import dict_row
from app.config import settings
from app.tenant_context import request_invite_hash, request_maintenance, request_session_hash, request_shop_id, request_user_email, request_user_id

pool = ConnectionPool(conninfo=settings.database_url, min_size=1, max_size=10, kwargs={"row_factory": dict_row})

@contextmanager
def get_conn():
    with pool.connection() as conn:
        try:
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT set_config('app.user_id', %s, false), set_config('app.user_email', %s, false), set_config('app.shop_id', %s, false), set_config('app.invite_hash', %s, false), set_config('app.session_hash', %s, false), set_config('app.maintenance', %s, false)",
                    (request_user_id.get() or "", request_user_email.get() or "", request_shop_id.get() or "", request_invite_hash.get() or "", request_session_hash.get() or "", "true" if request_maintenance.get() else "false"),
                )
            conn.commit()
            yield conn
        finally:
            conn.rollback()
            with conn.cursor() as cur:
                cur.execute(
                    "SELECT set_config('app.user_id', '', false), set_config('app.user_email', '', false), set_config('app.shop_id', '', false), set_config('app.invite_hash', '', false), set_config('app.session_hash', '', false), set_config('app.maintenance', 'false', false)"
                )
            conn.commit()