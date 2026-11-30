#!/bin/sh
# Railway entrypoint: run migrations then start the backend.
# Never exits with 0 on migration failure - blocks the backend from starting.
set -e

echo "=== Yukti: Running database migrations ==="

# Determine admin connection URL.
# MIGRATION_DATABASE_URL takes precedence (use the Railway PostgreSQL admin URL).
# Falls back to DATABASE_URL if the same account has schema-create privileges.
MIGRATE_URL="${MIGRATION_DATABASE_URL:-$DATABASE_URL}"

if [ -z "$MIGRATE_URL" ]; then
  echo "ERROR: Neither MIGRATION_DATABASE_URL nor DATABASE_URL is set."
  exit 1
fi

# App role password - must be set via Railway env vars, never default
if [ -z "$YUKTI_APP_PASSWORD" ]; then
  echo "ERROR: YUKTI_APP_PASSWORD must be set as a Railway environment variable."
  exit 1
fi

python /app/migrate.py \
  --database-url "$MIGRATE_URL" \
  --app-password "$YUKTI_APP_PASSWORD"

echo "=== Yukti: Migrations complete, starting backend ==="
exec uvicorn app.main:app --host 0.0.0.0 --port "${PORT:-8000}" --proxy-headers --forwarded-allow-ips="*"
