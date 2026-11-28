# Yukti — Your Business. Your Voice. Your Intelligence.

**Track:** Livelihoods and Small Business (Scaler × Wispr Flow Hackathon — *India Runs on Voice*)
**Authors:** Gangapuram Abhiram and Hasini Vinnakota

Yukti is a voice-first operations, multilingual communication, and financial record layer for small Indian restaurants and shops. Staff speak naturally in English, Hindi, Telugu, or code-mixed speech using deliberate Push-to-Talk (PTT) clips. Yukti converts those clips into validated orders, low-stock alerts, permission-gated purchase requests, translated captions, and reconciled daily sales.

## Quick start

Docker Compose starts the database, backend, and frontend without an `.env` file:

```bash
docker compose up
```

Open the dashboard at [http://localhost:3000](http://localhost:3000). The backend health endpoint is available at [http://localhost:8000/health](http://localhost:8000/health).

Simulated voice clips can be used without provider keys. Live speech transcription and external translation providers require their respective API keys to be set in the environment.

## Tests

Run the backend tests while the Compose services are running:

```bash
docker compose exec backend pytest -v
```
