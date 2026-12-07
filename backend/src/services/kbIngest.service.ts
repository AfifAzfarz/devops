import fs from "node:fs/promises";
import prisma from "../config/database.js";
import { embedTexts } from "./aiGateway.service.js";

/**
 * Knowledgebase ingestion: extracted text → chunks → embeddings → kb_chunks.
 *
 * The pipeline is deliberately inline (awaited by the upload route) rather
 * than a job queue: a document is at most a few MB of text, embeddings batch
 * at ~32 per call, and the KB page's status badges read the `status` column
 * either way — so a failed run is visible without operating a worker. The
 * status machine (pending → processing → ready | failed) is what keeps a
 * crash from leaving half-indexed text in the search set: RAG only ever reads
 * chunks whose document says `ready`.
 */

const CHUNK_CHARS = 1000;
const CHUNK_OVERLAP = 150;
const EMBED_BATCH = 32;

/** Rough chars-per-token, consistent with rag.service's budget math. */
const CHARS_PER_TOKEN = 4;

/**
 * Extract plain text from a stored file. Text-ish formats are read as utf8;
 * PDF and DOCX get their dedicated extractors. Images return "" — they are
 * not ingested into the KB (they ride into chat as vision input instead).
 */
export async function extractText(filePath: string, mimeType: string | null): Promise<string> {
  const lower = filePath.toLowerCase();

  if (lower.endsWith(".pdf")) {
    const buffer = await fs.readFile(filePath);
    // pdf-parse v2: a class with an explicit destroy() that releases the
    // PDF.js worker. Always destroy, even when extraction throws.
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: new Uint8Array(buffer) });
    try {
      const result = await parser.getText();
      return result.text ?? "";
    } finally {
      await parser.destroy();
    }
  }

  if (lower.endsWith(".docx")) {
    const mammoth = await import("mammoth");
    const result = await mammoth.extractRawText({ path: filePath });
    return result.value ?? "";
  }

  if (mimeType?.startsWith("text/") || isTextExtension(lower)) {
    return fs.readFile(filePath, "utf8");
  }

  return "";
}

function isTextExtension(lower: string): boolean {
  return (
    lower.endsWith(".txt") ||
    lower.endsWith(".md") ||
    lower.endsWith(".csv") ||
    lower.endsWith(".json") ||
    lower.endsWith(".log") ||
    lower.endsWith(".js") ||
    lower.endsWith(".ts") ||
    lower.endsWith(".tsx") ||
    lower.endsWith(".jsx") ||
    lower.endsWith(".py") ||
    lower.endsWith(".sql") ||
    lower.endsWith(".sh") ||
    lower.endsWith(".yml") ||
    lower.endsWith(".yaml") ||
    lower.endsWith(".html") ||
    lower.endsWith(".css")
  );
}

/** Split text into overlapping character chunks on the nearest boundary. */
export function chunkText(text: string): string[] {
  const clean = text.replace(/\r\n/g, "\n").replace(/\n{3,}/g, "\n\n").trim();
  if (!clean) return [];
  if (clean.length <= CHUNK_CHARS) return [clean];

  const chunks: string[] = [];
  let start = 0;
  while (start < clean.length) {
    let end = Math.min(start + CHUNK_CHARS, clean.length);
    if (end < clean.length) {
      // Prefer a paragraph break, then a sentence end, over a mid-word cut.
      const paragraph = clean.lastIndexOf("\n\n", end);
      const sentence = clean.lastIndexOf(". ", end);
      if (paragraph > start + CHUNK_CHARS / 2) end = paragraph + 1;
      else if (sentence > start + CHUNK_CHARS / 2) end = sentence + 1;
    }
    chunks.push(clean.slice(start, end).trim());
    if (end >= clean.length) break;
    start = end - CHUNK_OVERLAP;
  }
  return chunks.filter((chunk) => chunk.length > 0);
}

/**
 * Index a document: chunks its stored text, embeds them in batches, and
 * writes the vectors. Failures mark the document `failed` with the reason —
 * the KB page surfaces it — and never leave partial chunks searchable,
 * because the status only flips to `ready` after every chunk is written.
 */
export async function ingestDocument(documentId: number): Promise<void> {
  const document = await prisma.kbDocument.findUnique({ where: { id: documentId } });
  if (!document) return;

  await prisma.kbDocument.update({
    where: { id: documentId },
    data: { status: "processing", errorMessage: null },
  });

  try {
    await prisma.kbChunk.deleteMany({ where: { documentId } });

    const chunks = chunkText(document.contentText);
    if (chunks.length === 0) {
      await prisma.kbDocument.update({
        where: { id: documentId },
        data: { status: "failed", errorMessage: "No extractable text content", chunkCount: 0 },
      });
      return;
    }

    for (let i = 0; i < chunks.length; i += EMBED_BATCH) {
      const batch = chunks.slice(i, i + EMBED_BATCH);
      const vectors = await embedTexts(batch);

      await prisma.$transaction(
        batch.map((content, index) =>
          prisma.kbChunk.create({
            data: {
              documentId,
              chunkIndex: i + index,
              content,
              tokenEstimate: Math.ceil(content.length / CHARS_PER_TOKEN),
            },
          })
        )
      );

      // Vectors are written separately: Prisma cannot bind the pgvector type,
      // so each embedding goes over as a cast string (rag.service explains).
      for (let j = 0; j < vectors.length; j++) {
        const vector = vectors[j];
        const literal = `[${vector.map((n) => Number(n.toFixed(6))).join(",")}]`;
        await prisma.$executeRawUnsafe(
          `UPDATE kb_chunks SET embedding = $1::vector WHERE document_id = $2 AND chunk_index = $3`,
          literal,
          documentId,
          i + j
        );
      }
    }

    await prisma.kbDocument.update({
      where: { id: documentId },
      data: { status: "ready", chunkCount: chunks.length },
    });
  } catch (err) {
    await prisma.kbDocument.update({
      where: { id: documentId },
      data: {
        status: "failed",
        errorMessage: err instanceof Error ? err.message.slice(0, 500) : String(err),
      },
    });
  }
}

/** Reindex = drop the chunks and run the pipeline again. */
export async function reindexDocument(documentId: number): Promise<void> {
  await ingestDocument(documentId);
}
