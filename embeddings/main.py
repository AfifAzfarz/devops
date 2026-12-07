"""OpenAI-compatible embeddings endpoint backed by FastEmbed (MIT).

The GPU VM's gateway intentionally exposes only chat and model listing, so
this service exists solely to turn a batch of texts into vectors for the
platform's Knowledgebase. Model: BAAI/bge-large-en-v1.5 (MIT), 1024 dimensions — the
dimension the `kb_chunks.embedding vector(1024)` column was created with,
so it is a drop-in for the configured embedding model name.

No auth: the container is reachable only from the backend on the internal
Docker network; it is never published through nginx.
"""

from fastapi import FastAPI
from pydantic import BaseModel
from fastembed import TextEmbedding

app = FastAPI(title="Intelligent2u embeddings", version="1.0")

# Loaded once at startup; the weights live in the hf_cache volume, so a
# rebuild does not re-download them.
model = TextEmbedding(model_name="BAAI/bge-large-en-v1.5")


class EmbeddingRequest(BaseModel):
    model: str | None = None
    input: str | list[str]


@app.get("/healthz")
async def healthz():
    return {"ok": True, "model": "BAAI/bge-large-en-v1.5", "dim": 1024}


@app.post("/v1/embeddings")
async def embeddings(request: EmbeddingRequest):
    texts = [request.input] if isinstance(request.input, str) else request.input
    if not texts:
        return {"object": "list", "data": [], "model": request.model or "bge-large-en-v1.5"}

    vectors = [vector.tolist() for vector in model.embed(texts)]
    return {
        "object": "list",
        "data": [
            {"object": "embedding", "index": index, "embedding": vector}
            for index, vector in enumerate(vectors)
        ],
        "model": request.model or "bge-large-en-v1.5",
        "usage": {"prompt_tokens": 0, "total_tokens": 0},
    }
