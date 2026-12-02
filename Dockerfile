FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    SPATIAL_HOST=0.0.0.0 \
    SPATIAL_PORT=8765 \
    SPATIAL_ALLOW_LAN=1 \
    SPATIAL_MAX_WS_CLIENTS=4 \
    SPATIAL_YOLO_FP16=0

WORKDIR /app

RUN apt-get update && apt-get install -y --no-install-recommends \
    libgl1 \
    libglib2.0-0 \
    && rm -rf /var/lib/apt/lists/*

COPY local-server/requirements.txt /app/local-server/requirements.txt
RUN pip install --no-cache-dir -r /app/local-server/requirements.txt paho-mqtt

COPY dist /app/dist
COPY local-server /app/local-server

EXPOSE 8765

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8765/api/health', timeout=3)" || exit 1

CMD ["python", "local-server/app.py"]
