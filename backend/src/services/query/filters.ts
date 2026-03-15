import type { AISearchRequest, ParsedQuery } from '../../types';

// Build Vectorize metadata filter conditions (used by search API)
export function buildFilter(request: AISearchRequest): Record<string, unknown> {
  const filter: Record<string, unknown> = {};

  if (request.type) {
    filter['type'] = { $eq: request.type };
  }
  if (request.filters?.collection_id) {
    filter['collection_id'] = { $eq: request.filters.collection_id };
  }
  if (request.filters?.category) {
    filter['category'] = { $eq: request.filters.category };
  }
  if (request.filters?.score_min !== undefined || request.filters?.score_max !== undefined) {
    const scoreFilter: Record<string, number> = {};
    if (request.filters?.score_min !== undefined) {
      scoreFilter['$gte'] = request.filters.score_min;
    }
    if (request.filters?.score_max !== undefined) {
      scoreFilter['$lte'] = request.filters.score_max;
    }
    filter['score'] = scoreFilter;
  }

  return filter;
}

// Convert ParsedQuery.params into a Vectorize metadata filter
export async function buildFiltersFromParsed(
  db: D1Database,
  parsed: ParsedQuery,
): Promise<Record<string, unknown>> {
  const filter: Record<string, unknown> = {};
  const { params, tool } = parsed;

  // Set type filter based on tool
  if (tool === 'search_documents') {
    filter['type'] = { $eq: 'document' };
  } else if (tool === 'search_collections') {
    filter['type'] = { $eq: 'collection' };
  }

  // Apply category filter
  if (params.category) {
    filter['category'] = { $eq: params.category };
  }

  // Apply tag filter (pass-through — domain-specific lookups removed)
  if (params.tags && params.tags.length > 0) {
    filter['tags'] = { $in: params.tags };
  }

  // Apply date range filter
  if (params.date_from) {
    filter['date'] = { ...(filter['date'] as Record<string, unknown> ?? {}), $gte: params.date_from };
  }
  if (params.date_to) {
    filter['date'] = { ...(filter['date'] as Record<string, unknown> ?? {}), $lte: params.date_to };
  }

  return filter;
}
