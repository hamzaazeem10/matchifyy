# Matchify AI service. Build: docker build -t matchify-ai .   Run: docker run --env-file .env -v matchify-models:/data/models -p 8000:8000 matchify-ai
# One worker on purpose: retraining runs inside the process and swaps the models in when it finishes.
FROM python:3.13-slim
ENV PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 MATCHIFY_MODEL_DIR=/data/models PORT=8000
WORKDIR /app
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt
COPY config.py app.py ./
COPY matchify_ai ./matchify_ai
RUN useradd --create-home --uid 10001 matchify && mkdir -p /data/models && chown -R matchify /data
USER matchify
VOLUME ["/data/models"]
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s CMD python -c "import os,urllib.request;urllib.request.urlopen('http://127.0.0.1:'+os.environ['PORT']+'/health',timeout=4)"
CMD ["sh", "-c", "uvicorn app:app --host 0.0.0.0 --port ${PORT} --workers 1 --proxy-headers"]
