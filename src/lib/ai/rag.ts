import { prisma } from "../prisma";

export interface KnowledgeSearchHit {
  documentId: string;
  title: string;
  sourceType: string;
  sourceUrl?: string | null;
  chunkIndex: number;
  content: string;
  score: number;
}

/**
 * Splits a document into overlapping chunks for RAG indexing.
 */
export function chunkDocumentText(text: string, maxChunkSize = 700, overlap = 120): string[] {
  const cleaned = text.replace(/\r\n/g, "\n").trim();
  if (!cleaned) return [];
  if (cleaned.length <= maxChunkSize) return [cleaned];

  const chunks: string[] = [];
  let start = 0;
  while (start < cleaned.length) {
    const end = Math.min(start + maxChunkSize, cleaned.length);
    chunks.push(cleaned.slice(start, end).trim());
    if (end >= cleaned.length) break;
    start = Math.max(0, end - overlap);
  }
  return chunks;
}

export function extractKeywords(text: string): string[] {
  return Array.from(
    new Set(
      text
        .toLowerCase()
        .split(/[\s,.;:!?()[\]{}"'\n\t/\\-]+/)
        .map((t) => t.trim())
        .filter((t) => t.length >= 2)
    )
  ).slice(0, 60);
}

/**
 * Lightweight deterministic bag-of-trigrams embedding for hybrid semantic fallback
 * when external embedding API is not configured.
 */
export function computeLocalEmbedding(text: string, dims = 64): number[] {
  const vec = new Array<number>(dims).fill(0);
  const normalized = text.toLowerCase().replace(/\s+/g, " ").trim();
  for (let i = 0; i < normalized.length - 2; i++) {
    let hash = 2166136261;
    for (let j = 0; j < 3; j++) {
      hash ^= normalized.charCodeAt(i + j);
      hash = Math.imul(hash, 16777619);
    }
    const idx = Math.abs(hash) % dims;
    vec[idx] = (vec[idx] ?? 0) + 1;
  }
  const norm = Math.sqrt(vec.reduce((acc, v) => acc + v * v, 0)) || 1;
  return vec.map((v) => Number((v / norm).toFixed(5)));
}

export function cosineSimilarity(a: number[], b: number[]): number {
  const len = Math.min(a.length, b.length);
  if (len === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < len; i++) {
    const av = a[i] ?? 0;
    const bv = b[i] ?? 0;
    dot += av * bv;
    normA += av * av;
    normB += bv * bv;
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  return denom === 0 ? 0 : dot / denom;
}

/**
 * Indexes a KnowledgeDocument into KnowledgeChunks with keywords and vector embeddings.
 */
export async function indexKnowledgeDocument(documentId: string): Promise<number> {
  const doc = await prisma.knowledgeDocument.findUnique({
    where: { id: documentId },
  });
  if (!doc) throw new Error("KnowledgeDocument not found");

  const chunks = chunkDocumentText(doc.content);

  await prisma.$transaction(async (tx) => {
    await tx.knowledgeChunk.deleteMany({ where: { documentId } });
    for (let i = 0; i < chunks.length; i++) {
      const chunkText = chunks[i]!;
      await tx.knowledgeChunk.create({
        data: {
          documentId,
          chunkIndex: i,
          content: chunkText,
          keywords: extractKeywords(chunkText),
          embedding: computeLocalEmbedding(chunkText),
          tokenCount: Math.ceil(chunkText.length / 4),
          metadata: { title: doc.title, sourceType: doc.sourceType, version: doc.version },
        },
      });
    }
    await tx.knowledgeDocument.update({
      where: { id: documentId },
      data: { indexedAt: new Date() },
    });
  });

  return chunks.length;
}

/**
 * Hybrid Search (Keyword overlap + Semantic Cosine Similarity) over active Knowledge Base.
 */
export async function searchKnowledgeBase(
  query: string,
  limit = 4
): Promise<KnowledgeSearchHit[]> {
  const chunks = await prisma.knowledgeChunk.findMany({
    where: { document: { isActive: true } },
    include: {
      document: {
        select: { id: true, title: true, sourceType: true, sourceUrl: true },
      },
    },
    take: 200,
  });

  if (chunks.length === 0) return [];

  const qLower = query.toLowerCase();
  const qKeywords = extractKeywords(query);
  const qEmbedding = computeLocalEmbedding(query);

  const scored: KnowledgeSearchHit[] = chunks.map((chunk) => {
    const contentLower = chunk.content.toLowerCase();
    const titleLower = chunk.document.title.toLowerCase();

    // Keyword score
    let kwMatches = 0;
    for (const kw of qKeywords) {
      if (contentLower.includes(kw) || titleLower.includes(kw)) {
        kwMatches += 1;
      }
    }
    const kwScore = qKeywords.length > 0 ? kwMatches / qKeywords.length : 0;
    const exactBonus = contentLower.includes(qLower) ? 0.35 : 0;

    // Semantic cosine score
    const emb = Array.isArray(chunk.embedding)
      ? (chunk.embedding as number[])
      : computeLocalEmbedding(chunk.content);
    const semScore = cosineSimilarity(qEmbedding, emb);

    const score = Number((kwScore * 0.55 + semScore * 0.45 + exactBonus).toFixed(4));

    return {
      documentId: chunk.document.id,
      title: chunk.document.title,
      sourceType: chunk.document.sourceType,
      sourceUrl: chunk.document.sourceUrl,
      chunkIndex: chunk.chunkIndex,
      content: chunk.content,
      score,
    };
  });

  return scored
    .filter((h) => h.score > 0.12)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit);
}
