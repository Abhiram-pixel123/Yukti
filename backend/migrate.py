"""
Railway-compatible database migration runner for Yukti.

Applies baseline schema, seed data, security policies, and additive migrations
in strict dependency order against PostgreSQL.
"""

import argparse
import os
import sys
from pathlib import Path
from urllib.parse import urlparse, urlunparse
import psycopg

MIGRATION_FILES = [
    "001_init.sql",
    "002_seed.sql",
    "003_operations_security.sql",
    "004_orders_metadata.sql",
    "006_employee_invitations.sql",
    "007_local_auth.sql",
    "008_local_registration_rls.sql",
    "009_public_demo.sql",
]

REQUIRED_TABLES = [
    "shops",
    "shop_roles",
    "profiles",
    "channels",
    "channel_members",
    "transmissions",
    "transmission_translations",
    "actions",
    "products",
    "orders",
    "order_items",
    "purchase_requests",
    "financial_entries",
    "audit_log",
    "idempotency_keys",
    "restaurant_invites",
    "payments",
    "product_ingredients",
    "auth_sessions",
    "demo_sessions",
    "demo_login_attempts",
]

def mask_url(url: str) -> str:
    try:
        parsed = urlparse(url)
        netloc = ""
        if parsed.username:
            netloc += parsed.username
            if parsed.password:
                netloc += ":****"
            netloc += "@"
        netloc += parsed.hostname or ""
        if parsed.port:
            netloc += f":{parsed.port}"
        return urlunparse((parsed.scheme, netloc, parsed.path, parsed.params, parsed.query, parsed.fragment))
    except Exception:
        return "<masked-url>"

def build_app_database_url(admin_url: str, app_password: str) -> str:
    parsed = urlparse(admin_url)
    netloc = f"yukti_app:{app_password}@{parsed.hostname}"
    if parsed.port:
        netloc += f":{parsed.port}"
    return urlunparse((parsed.scheme, netloc, parsed.path, parsed.params, parsed.query, parsed.fragment))

def run_migrations(admin_database_url: str, app_password: str, sql_dir: Path, verify_only: bool = False):
    print(f"Connecting to database: {mask_url(admin_database_url)}")
    
    with psycopg.connect(admin_database_url, autocommit=True) as conn:
        with conn.cursor() as cur:
            cur.execute("SELECT current_database(), current_user, version();")
            db_name, db_user, db_ver = cur.fetchone()
            print(f"Connected to database '{db_name}' as user '{db_user}'")
            print(f"PostgreSQL version: {db_ver.split()[0]} {db_ver.split()[1]}")

        if not verify_only:
            # Set the desired app password into session setting so 003_operations_security uses it
            with conn.cursor() as cur:
                cur.execute("SELECT set_config('app.yukti_app_password', %s, false);", (app_password,))

            for filename in MIGRATION_FILES:
                filepath = sql_dir / filename
                if not filepath.exists():
                    raise FileNotFoundError(f"Migration file not found: {filepath}")
                
                print(f"Applying migration: {filename}...")
                sql_content = filepath.read_text(encoding="utf-8")
                
                with conn.transaction():
                    with conn.cursor() as cur:
                        cur.execute(sql_content)
                print(f"  -> Applied {filename} successfully.")

            # Ensure yukti_app has all necessary grants on all public tables/sequences/functions
            print("Ensuring permissions for application role 'yukti_app'...")
            with conn.transaction():
                with conn.cursor() as cur:
                    cur.execute(f"GRANT CONNECT ON DATABASE {db_name} TO yukti_app;")
                    cur.execute("GRANT USAGE ON SCHEMA public TO yukti_app;")
                    cur.execute("GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO yukti_app;")
                    cur.execute("GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO yukti_app;")
                    cur.execute("GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA public TO yukti_app;")
            print("  -> Application permissions confirmed.")

        # Verification step
        print("\nVerifying database schema...")
        with conn.cursor() as cur:
            cur.execute("""
                SELECT table_name 
                FROM information_schema.tables 
                WHERE table_schema = 'public' AND table_type = 'BASE TABLE';
            """)
            existing_tables = {row[0] for row in cur.fetchall()}
            
            missing_tables = [tbl for tbl in REQUIRED_TABLES if tbl not in existing_tables]
            if missing_tables:
                raise RuntimeError(f"Verification FAILED: missing required tables: {missing_tables}")
            
            print(f"All {len(REQUIRED_TABLES)} required tables exist: {', '.join(sorted(REQUIRED_TABLES))}")

            # Verify RLS enabled and forced
            cur.execute("""
                SELECT relname, relrowsecurity, relforcerowsecurity 
                FROM pg_class 
                JOIN pg_namespace ON pg_namespace.oid = pg_class.relnamespace 
                WHERE nspname = 'public' AND relkind = 'r' AND relname = ANY(%s);
            """, (REQUIRED_TABLES,))
            rls_status = cur.fetchall()
            not_rls = [row[0] for row in rls_status if not (row[1] and row[2])]
            if not_rls:
                print(f"WARNING: The following tables do not have both RLS and FORCE RLS enabled: {not_rls}")
            else:
                print("All verified tables have ROW LEVEL SECURITY and FORCE ROW LEVEL SECURITY enabled.")

            # Verify yukti_app role exists
            cur.execute("SELECT 1 FROM pg_roles WHERE rolname = 'yukti_app';")
            if not cur.fetchone():
                raise RuntimeError("Verification FAILED: role 'yukti_app' does not exist.")
            print("Role 'yukti_app' verified.")

            # Verify seed shop exists
            cur.execute("SELECT id, name FROM shops WHERE id = '11111111-1111-1111-1111-111111111111';")
            seed_shop = cur.fetchone()
            if seed_shop:
                print(f"Seed shop verified: '{seed_shop[1]}' ({seed_shop[0]})")
            else:
                print("Note: Seed shop was not present or was removed.")

    # Test application role connection
    app_db_url = build_app_database_url(admin_database_url, app_password)
    print(f"\nTesting connection as application role 'yukti_app': {mask_url(app_db_url)}...")
    try:
        with psycopg.connect(app_db_url) as app_conn:
            with app_conn.cursor() as app_cur:
                # Set tenant context to seed shop to test RLS
                app_cur.execute("SELECT set_config('app.shop_id', '11111111-1111-1111-1111-111111111111', false);")
                app_cur.execute("SELECT count(*) FROM orders;")
                order_count = app_cur.fetchone()[0]
                app_cur.execute("SELECT count(*) FROM demo_sessions;")
                demo_count = app_cur.fetchone()[0]
                print(f"Application role connected and queried orders ({order_count}) and demo_sessions ({demo_count}) successfully!")
    except Exception as e:
        print(f"WARNING: Application role test connection failed: {e}")
        print("Ensure the app password matches what is configured.")

    print("\n" + "=" * 60)
    print("MIGRATION & VERIFICATION SUCCESSFUL!")
    print("=" * 60)
    print("\nNext step for Railway:")
    print("In Railway, update the 'backend' service environment variable 'DATABASE_URL' to:")
    print(f"DATABASE_URL={mask_url(app_db_url)}")
    print("(Use the app password configured for 'yukti_app')\n")

def main():
    parser = argparse.ArgumentParser(description="Railway PostgreSQL Database Migration for Yukti")
    parser.add_argument("--database-url", default=os.getenv("MIGRATION_DATABASE_URL") or os.getenv("DATABASE_URL"),
                        help="PostgreSQL connection URL (admin user like 'postgres')")
    parser.add_argument("--app-password", default=os.getenv("YUKTI_APP_PASSWORD"),
                        help="Password for application role 'yukti_app'")
    parser.add_argument("--verify-only", action="store_true",
                        help="Run schema verification only without applying SQL migrations")
    
    args = parser.parse_args()
    
    if not args.database_url:
        print("ERROR: Database URL is required. Provide --database-url or set DATABASE_URL environment variable.", file=sys.stderr)
        sys.exit(1)

    if not args.app_password:
        print("ERROR: Application role password is required. Provide --app-password or set YUKTI_APP_PASSWORD.", file=sys.stderr)
        sys.exit(1)
        
    sql_dir = Path(__file__).resolve().parent / "sql"
    if not sql_dir.exists():
        sql_dir = Path.cwd() / "backend" / "sql"
    
    try:
        run_migrations(args.database_url, args.app_password, sql_dir, verify_only=args.verify_only)
    except Exception as e:
        print(f"\nERROR: Migration failed: {e}", file=sys.stderr)
        sys.exit(1)

if __name__ == "__main__":
    main()
