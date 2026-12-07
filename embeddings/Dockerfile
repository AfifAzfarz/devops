# Self-hosted embeddings service — MIT-licensed FastEmbed + BAAI/bge-m3.
#
# The AI gateway on the GPU VM exposes only chat + models, so this small
# service provides the OpenAI-compatible /v1/embeddings surface the platform's
# Knowledgebase needs. It is CPU-friendly (ONNX Runtime); a GPU is optional.
# The model is downloaded on first boot and cached in the `hf_cache` volume.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    HF_HOME=/app/.cache

WORKDIR /app
RUN apt-get update \
 && apt-get install -y --no-install-recommends libgomp1 \
 && rm -rf /var/lib/apt/lists/*

RUN pip install --no-cache-dir "fastembed>=0.6,<1" "fastapi>=0.115" "uvicorn[standard]>=0.30"

COPY main.py .

EXPOSE 8090

CMD ["uvicorn", "main:app", "--host", "0.0.0.0", "--port", "8090"]
