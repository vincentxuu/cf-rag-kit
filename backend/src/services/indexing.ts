import { Env, AIDocument, AIDocumentMetadata } from '../types';
import { EmbeddingService } from './embedding';
import { CONTEXTUAL_CHUNK_PROMPT } from '../utils/ai-prompts';

const CONTEXT_GENERATION_BATCH_SIZE = 5; // Max concurrent LLM calls to stay within Workers AI rate limits

const VECTORIZE_UPSERT_BATCH_SIZE = 1000;
const VECTORIZE_DELETE_BATCH_SIZE = 100; // Vectorize deleteByIds limit

interface IndexResult {
  indexed: number;
  failed: number;
}

export class IndexingService {
  private embeddingService: EmbeddingService;

  constructor(private env: Env) {
    this.embeddingService = new EmbeddingService(env);
  }

  /** Delete all existing vectors and D1 records for a given document type */
  async clearType(type: string): Promise<void> {
    const existing = await this.env.DB.prepare(
      'SELECT embedding_id FROM ai_documents WHERE type = ? AND embedding_id IS NOT NULL'
    )
      .bind(type)
      .all<{ embedding_id: string }>();

    const ids = existing.results.map((r) => r.embedding_id);
    if (ids.length > 0) {
      // Delete Vectorize entries in batches (max 100 per call)
      for (let i = 0; i < ids.length; i += VECTORIZE_DELETE_BATCH_SIZE) {
        await this.env.VECTORIZE.deleteByIds(ids.slice(i, i + VECTORIZE_DELETE_BATCH_SIZE));
      }
    }

    await this.env.DB.prepare('DELETE FROM ai_documents WHERE type = ?').bind(type).run();
  }

  private async getContextualModel(): Promise<string> {
    const row = await this.env.DB.prepare(
      `SELECT value FROM ai_config WHERE key = 'contextual_rag_model'`
    ).first<{ value: string }>();
    return row?.value ?? '@cf/meta/llama-3.1-8b-instruct';
  }

  private async loadContextualChunkPrompt(): Promise<string> {
    try {
      const row = await this.env.DB.prepare(
        `SELECT content FROM ai_prompts WHERE name = 'contextual_chunk_prompt' AND status = 'active'`
      ).first<{ content: string }>();
      if (!row?.content) return CONTEXTUAL_CHUNK_PROMPT;
      // Validate required template variables; fall back if missing
      const required = ['{type}', '{content}'];
      if (required.some((v) => !row.content.includes(v))) return CONTEXTUAL_CHUNK_PROMPT;
      return row.content;
    } catch {
      return CONTEXTUAL_CHUNK_PROMPT;
    }
  }

  /** Generate a semantic summary for a single chunk via LLM; returns empty string on failure */
  private async generateContextSummary(text: string, type: string, model: string, promptTemplate: string): Promise<string> {
    const prompt = promptTemplate
      .replace('{type}', type)
      .replace('{content}', text);
    try {
      const result = await (this.env.AI.run as Function)(model, {
        messages: [{ role: 'user', content: prompt }],
        max_tokens: 80,
      });
      return (result as { response?: string }).response?.trim() ?? '';
    } catch {
      return '';
    }
  }

  /** Generate contextual summaries for a batch of documents (parallel with concurrency cap) */
  private async generateContextSummaries(
    documents: Array<{ text: string }>,
    type: string,
    model: string,
    promptTemplate: string
  ): Promise<string[]> {
    const summaries: string[] = new Array(documents.length).fill('');
    for (let i = 0; i < documents.length; i += CONTEXT_GENERATION_BATCH_SIZE) {
      const batch = documents.slice(i, i + CONTEXT_GENERATION_BATCH_SIZE);
      const results = await Promise.allSettled(
        batch.map((doc) => this.generateContextSummary(doc.text, type, model, promptTemplate))
      );
      results.forEach((result, j) => {
        summaries[i + j] = result.status === 'fulfilled' ? result.value : '';
      });
    }
    return summaries;
  }

  /**
   * Index a set of documents into Vectorize and D1.
   *
   * Contextual RAG two-phase indexing:
   *   Phase 1 (synchronous): embed original text → upsert to Vectorize → insert to D1
   *   Phase 2 (background via waitUntil): generate LLM semantic summary → re-embed (summary + original) → overwrite Vectorize vectors
   *   D1 retains original text; the LLM generation context remains clean.
   */
  async indexDocuments(
    type: string,
    documents: Array<{ sourceId: string; text: string; metadata: AIDocumentMetadata }>,
    ctx?: { waitUntil(p: Promise<unknown>): void }
  ): Promise<IndexResult> {
    let indexed = 0;
    let failed = 0;

    // Phase 1: embed original texts (fast path, no LLM)
    const embeddings = await this.embeddingService.embedBatch(documents.map((d) => d.text));

    const vectors: Array<{ id: string; values: number[]; metadata: Record<string, unknown> }> = [];
    const dbInserts: Array<{ id: string; sourceId: string; text: string; metadata: string; embeddingId: string }> = [];

    for (let i = 0; i < documents.length; i++) {
      const embedding = embeddings[i];
      if (!embedding || embedding.length === 0) {
        failed++;
        continue;
      }

      const docId = `${type}-${documents[i].sourceId}`;

      vectors.push({
        id: docId,
        values: embedding,
        metadata: {
          type,
          ...documents[i].metadata,
        },
      });

      dbInserts.push({
        id: docId,
        sourceId: documents[i].sourceId,
        text: documents[i].text,
        metadata: JSON.stringify(documents[i].metadata),
        embeddingId: docId,
      });
    }

    // Write to Vectorize in batches
    for (let i = 0; i < vectors.length; i += VECTORIZE_UPSERT_BATCH_SIZE) {
      try {
        await this.env.VECTORIZE.upsert(vectors.slice(i, i + VECTORIZE_UPSERT_BATCH_SIZE));
      } catch (error) {
        console.error(`Vectorize upsert failed at batch ${i}:`, error);
        failed += Math.min(VECTORIZE_UPSERT_BATCH_SIZE, vectors.length - i);
        continue;
      }
    }

    // Write to D1
    for (const doc of dbInserts) {
      try {
        await this.env.DB.prepare(`
          INSERT OR REPLACE INTO ai_documents (id, type, source_id, text, metadata, embedding_id, updated_at)
          VALUES (?, ?, ?, ?, ?, ?, datetime('now'))
        `)
          .bind(doc.id, type, doc.sourceId, doc.text, doc.metadata, doc.embeddingId)
          .run();
        indexed++;
      } catch (error) {
        console.error(`D1 insert failed for ${doc.id}:`, error);
        failed++;
      }
    }

    // Phase 2: background contextual enrichment (non-blocking)
    if (ctx && dbInserts.length > 0) {
      ctx.waitUntil(this.enrichWithContextualSummaries(type, documents, dbInserts));
    }

    return { indexed, failed };
  }

  /** Background task: generate LLM summaries and overwrite Vectorize vectors with enriched embeddings */
  private async enrichWithContextualSummaries(
    type: string,
    documents: Array<{ sourceId: string; text: string; metadata: AIDocumentMetadata }>,
    dbInserts: Array<{ id: string }>
  ): Promise<void> {
    try {
      const [model, promptTemplate] = await Promise.all([
        this.getContextualModel(),
        this.loadContextualChunkPrompt(),
      ]);
      const summaries = await this.generateContextSummaries(documents, type, model, promptTemplate);
      const enrichedTexts = documents.map((d, i) =>
        summaries[i] ? `${summaries[i]}\n\n${d.text}` : d.text
      );

      const enrichedEmbeddings = await this.embeddingService.embedBatch(enrichedTexts);

      const enrichedVectors: Array<{ id: string; values: number[]; metadata: Record<string, unknown> }> = [];
      for (let i = 0; i < documents.length; i++) {
        const embedding = enrichedEmbeddings[i];
        if (!embedding || embedding.length === 0) continue;
        enrichedVectors.push({
          id: dbInserts[i].id,
          values: embedding,
          metadata: { type, ...documents[i].metadata },
        });
      }

      for (let i = 0; i < enrichedVectors.length; i += VECTORIZE_UPSERT_BATCH_SIZE) {
        await this.env.VECTORIZE.upsert(enrichedVectors.slice(i, i + VECTORIZE_UPSERT_BATCH_SIZE));
      }
    } catch (error) {
      console.error(`Background contextual enrichment failed for type=${type}:`, error);
    }
  }

  /**
   * Full reindex: clear existing vectors and documents for the given type, then reindex from D1.
   * Paginates to avoid Worker CPU/time limits.
   */
  async reindexFromDB(
    type: string,
    sourceTable: string,
    buildDocument: (row: Record<string, unknown>) => { text: string; metadata: AIDocumentMetadata },
    offset = 0,
    limit = 100,
    ctx?: { waitUntil(p: Promise<unknown>): void }
  ): Promise<IndexResult & { hasMore: boolean; nextOffset: number }> {
    if (offset === 0) await this.clearType(type);

    const rows = await this.env.DB.prepare(
      `SELECT * FROM ${sourceTable} ORDER BY id LIMIT ? OFFSET ?`
    ).bind(limit, offset).all<Record<string, unknown>>();

    const totalRow = await this.env.DB.prepare(
      `SELECT COUNT(*) as count FROM ${sourceTable}`
    ).first<{ count: number }>();
    const total = totalRow?.count ?? 0;

    if (!rows.results.length) {
      return { indexed: 0, failed: 0, hasMore: false, nextOffset: offset };
    }

    const documents = rows.results.map((row) => {
      const { text, metadata } = buildDocument(row);
      return {
        sourceId: String(row['id']),
        text,
        metadata,
      };
    });

    const result = await this.indexDocuments(type, documents, ctx);
    const hasMore = offset + rows.results.length < total;

    return { ...result, hasMore, nextOffset: offset + limit };
  }
}
