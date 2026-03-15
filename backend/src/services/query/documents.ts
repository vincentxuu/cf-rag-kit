import type { AIDocument, AIDocumentMetadata, AISource } from '../../types';

// Batch-fetch documents from D1
export async function getDocuments(db: D1Database, ids: string[]): Promise<Map<string, AIDocument>> {
  const result = new Map<string, AIDocument>();
  if (ids.length === 0) return result;

  const placeholders = ids.map(() => '?').join(', ');
  const docs = await db.prepare(
    `SELECT * FROM ai_documents WHERE embedding_id IN (${placeholders})`
  )
    .bind(...ids)
    .all<AIDocument>();

  for (const doc of docs.results) {
    result.set(doc.embedding_id ?? doc.id, doc);
  }
  return result;
}

// Extract title from document; uses metadata title field or first line of text
export function extractTitle(doc: AIDocument): string {
  if (doc.metadata) {
    try {
      const meta = JSON.parse(doc.metadata) as AIDocumentMetadata;
      if (meta.title) return meta.title;
    } catch { /* ignore */ }
  }
  const firstLine = doc.text.split('\n')[0].trim();
  if (firstLine) return firstLine;
  return doc.source_id;
}

// Build a concise excerpt from document fields: content, category, tags
export function buildExcerpt(doc: AIDocument): string {
  if (doc.metadata) {
    try {
      const meta = JSON.parse(doc.metadata) as AIDocumentMetadata;
      const parts: string[] = [];
      if (meta.category) parts.push(meta.category);
      if (meta.tags && meta.tags.length > 0) parts.push(meta.tags.join(', '));
      if (parts.length > 0) {
        const contentSnippet = doc.text.slice(0, 200).replace(/\n/g, ' ');
        return [contentSnippet, ...parts].join(' · ');
      }
    } catch { /* ignore */ }
  }
  return doc.text.slice(0, 200).replace(/\n/g, ' ');
}

// Build URL for a document using a generic pattern
export function buildUrl(doc: AIDocument): string | undefined {
  if (doc.metadata) {
    try {
      const meta = JSON.parse(doc.metadata) as AIDocumentMetadata;
      // Allow metadata to specify a custom URL via a generic field
      if ((meta as Record<string, unknown>)['url']) {
        return (meta as Record<string, unknown>)['url'] as string;
      }
    } catch { /* ignore */ }
  }
  return `/documents/${doc.source_id}`;
}

// Post-process LLM answer: replace known document titles with markdown links.
// Sorts by title length (longest first) to avoid partial matches on shorter names.
export function injectDocumentLinks(text: string, sources: AISource[]): string {
  let result = text;
  const documentSources = sources
    .filter((s) => s.url && s.title)
    .sort((a, b) => b.title.length - a.title.length);

  for (const source of documentSources) {
    const name = source.title;
    const url = source.url!;
    const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

    // Step 1: standalone **name** (not already in a link) → [**name**](url)
    result = result.replace(
      new RegExp(`(?<!\\[)\\*\\*${escaped}\\*\\*(?!\\]\\()`, 'gi'),
      `[**${name}**](${url})`,
    );

    // Step 2: plain text name (excluding already-linked occurrences) → [name](url)
    result = result.replace(
      new RegExp(`(?<!\\[\\*\\*|\\[)${escaped}(?!\\*\\*\\]|\\])`, 'gi'),
      `[${name}](${url})`,
    );
  }
  return result;
}
