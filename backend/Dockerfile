FROM python:3.11-slim

RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg && rm -rf /var/lib/apt/lists/*

WORKDIR /app
ENV PYTHONPATH=/app
COPY backend/requirements.txt ./requirements.txt
RUN pip install --no-cache-dir -r requirements.txt

COPY backend/app ./app
COPY backend/tests ./tests
COPY backend/eval ./eval
COPY speech_dataset ./speech_dataset
RUN mkdir -p /app/data/voice-clips

CMD ["uvicorn", "app.main:app", "--host", "0.0.0.0", "--port", "8000"]