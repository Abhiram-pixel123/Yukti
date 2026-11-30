FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV PYTHONPATH=/app
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY backend/tests ./tests
COPY backend/eval ./eval
COPY backend/sql ./sql
COPY backend/migrate.py ./migrate.py
COPY backend/entrypoint.sh ./entrypoint.sh
COPY speech_dataset ./speech_dataset
RUN mkdir -p /app/data/voice-clips && chmod +x /app/entrypoint.sh

ENTRYPOINT ["/app/entrypoint.sh"]