import argparse
from datetime import datetime, timedelta, timezone
import hashlib
import secrets

from app.db import get_conn
from app.tenant_context import request_shop_id, request_user_email, request_user_id


def main() -> None:
    parser = argparse.ArgumentParser(description="Issue a one-time activation code for a legacy Yukti account")
    parser.add_argument("--email", required=True, help="Email address already on the restaurant profile")
    args = parser.parse_args()
    email = args.email.strip().lower()

    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM authenticate_profile(%s)", (email,))
            profile = cur.fetchone()
    if not profile:
        parser.error("No existing Yukti account matches that email")
    if profile["password_hash"] is not None:
        parser.error("This account already has a password and does not need activation")

    user_id = str(profile["user_id"])
    shop_id = str(profile["shop_id"])
    code = secrets.token_urlsafe(32)
    code_hash = hashlib.sha256(code.encode("utf-8")).hexdigest()
    expires_at = datetime.now(timezone.utc) + timedelta(days=7)
    request_user_id.set(user_id)
    request_user_email.set(email)
    request_shop_id.set(shop_id)

    with get_conn() as conn:
        with conn.transaction():
            with conn.cursor() as cur:
                cur.execute(
                    """UPDATE restaurant_invites
                       SET revoked_at = NOW()
                       WHERE lower(invited_email) = %s
                         AND redeemed_at IS NULL
                         AND revoked_at IS NULL""",
                    (email,),
                )
                cur.execute(
                    """INSERT INTO restaurant_invites
                       (shop_id, code_hash, role_key, created_by, expires_at,
                        invited_name, invited_email, delivery_status)
                       VALUES (%s, %s, %s, %s, %s, %s, %s, 'code_only')""",
                    (
                        shop_id,
                        code_hash,
                        profile["role_key"],
                        user_id,
                        expires_at,
                        profile["name"],
                        email,
                    ),
                )

    print(f"Activation code for {email} (expires {expires_at.isoformat()}):")
    print(code)


if __name__ == "__main__":
    main()
