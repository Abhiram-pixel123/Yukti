# Yukti — Your Business. Your Voice. Your Intelligence.

**Track:** Livelihoods and Small Business (Scaler × Wispr Flow Hackathon — *India Runs on Voice*)
**Authors:** Gangapuram Abhiram and Hasini Vinnakota

Yukti is a voice-first operations, multilingual communication, and financial record layer for small Indian restaurants and shops. Staff speak naturally in English, Hindi, Telugu, or code-mixed speech using deliberate Push-to-Talk (PTT) clips. Yukti converts those clips into validated orders, low-stock alerts, permission-gated purchase requests, translated captions, and reconciled daily sales.

## Quick start

Docker Compose starts the database, backend, and frontend:

```bash
cp .env.example .env
# Replace both password values in .env with unique random passwords.
docker compose up
```

The `.env` file is ignored by Git; do not commit it. If you already have a
database volume, keep using the credentials that initialized it or rotate the
database passwords deliberately before changing them in `.env`.

Open the application at [http://localhost:3000](http://localhost:3000). The backend health endpoint remains available at [http://localhost:8000/health](http://localhost:8000/health).

Authentication is self-hosted by the FastAPI backend and PostgreSQL. No external identity provider, API key, or signing secret is needed. Owners create an account with their name, email, password, and restaurant name. Each account is permanently associated with its server-assigned restaurant and role. Passwords are stored as salted scrypt hashes; successful logins create random, database-backed sessions sent only in HttpOnly cookies.

### Employee invitations

Only an owner can invite an employee. The owner enters the employee's name, email, and role, then shares the generated one-time activation code directly with them. The employee enters the invited email, code, and a new password in Yukti; the server checks the code, email, expiry, restaurant, and assigned role before creating the account. The code is stored only as a hash and cannot be reused.

The authentication migration is idempotent and runs through the `auth-migrate` Compose service, including when a database volume already exists. It adds a nullable password hash to existing profiles and does not recreate or wipe restaurant data. Existing profiles created before local authentication need a one-time operator-issued activation code:

```bash
docker compose exec backend python -m app.issue_activation --email owner@example.com
```

Share the printed code with that existing account holder and have them use **Activate invitation** to set a password. The code is shown only once and expires after seven days.

The local Whisper service and existing voice-order workflow continue to run without API keys. Optional provider integrations remain disabled unless explicitly configured.

### Public demo

On the sign-in screen, choose **Explore Yukti — Demo Login** to open a dedicated demo restaurant without an account. The demo has Owner, Manager, Waiter, and Kitchen identities; use the role cards at the top to switch roles. Waiter voice sample commands can create demo orders, and Kitchen can advance those orders through its normal status controls. Demo users cannot invite employees.

The demo role is resolved from a random, database-backed HttpOnly session cookie, not from client role state or request headers. Every visitor receives a separate restaurant tenant, and existing tenant RLS and role checks continue to apply. Demo sessions expire after four hours. The Owner role can restore the demo workspace from **Reset demo data**. To limit resource use, the service rate-limits demo logins, caps active workspaces and demo voice activity, and expires inactive workspaces. The `009_public_demo.sql` migration is applied by the Compose `auth-migrate` service; it does not delete or rewrite existing restaurant records.

The multilingual order parser loads food names and aliases from `speech_dataset/catalog.json`, but only orders items present in the active restaurant's menu. `speech_dataset/order_utterances.jsonl` supplies parser regression examples. Keep `speech_dataset/` at the repository root; the backend Docker build packages it with the application.

The SQL initialization includes the additive employee-invitation and local-auth migrations. The backend connects through the non-superuser `yukti_app` role. The Compose migration service applies the authentication changes without dropping existing tables or data.

## Tests

Run the backend tests while the Compose services are running:

```bash
docker compose exec backend pytest -v
```
