import { PipelineStepMeta, StepId, SkipCondition } from './types';

// Skip for non-RAG query types: sql/hybrid/clarification-needed/general-knowledge
// (used by hyde through source-assembly — 8 steps)
const NON_RAG_SKIP: SkipCondition[] = [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'hybrid', 'clarification-needed'] }];

// Skip for sql/clarification-needed/general-knowledge (not hybrid — used by judge and self-reflection)
const GK_SQL_SKIP: SkipCondition[] = [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'clarification-needed'] }];

// Registry keyed by step ID for O(1) lookup
export const STEP_REGISTRY: Record<StepId, PipelineStepMeta> = {
  'semantic-cache': {
    id: 'semantic-cache',
    name: 'Semantic Cache Check',
    description: 'Match similar queries in vector space and return a cached response on hit',
    phase: 'pre-retrieval',
    defaultEnabled: true,
    defaultOrder: 0,
    requires: [],
    provides: ['earlyReturn'],
  },
  'tool-selection': {
    id: 'tool-selection',
    name: 'Tool Calling (LLM A)',
    description: 'Parse query intent and classify queryType (simple/complex/general-knowledge/sql/hybrid/clarification-needed), extract search parameters',
    phase: 'pre-retrieval',
    defaultEnabled: true,
    defaultOrder: 1,
    requires: [],
    provides: ['queryType', 'parsedQuery', 'effectiveLlmModel', 'sqlTemplate', 'sqlParams', 'clarificationType', 'strategyHint'],
  },
  'text-to-sql': {
    id: 'text-to-sql',
    name: 'Text-to-SQL Direct Query',
    description: 'Execute SQL template queries for count/stats/filter questions, or fetch hybrid candidates',
    phase: 'pre-retrieval',
    defaultEnabled: true,
    defaultOrder: 2,
    requires: ['queryType', 'parsedQuery'],
    provides: ['earlyReturn', 'sqlCandidates', 'sqlContext'],
    skipWhen: [{ field: 'queryType', operator: 'in', value: ['simple', 'complex', 'general-knowledge'] }],
  },
  'hyde': {
    id: 'hyde',
    name: 'HyDE Hypothetical Document Generation',
    description: 'Generate a hypothetical ideal answer document to improve semantic search recall',
    phase: 'pre-retrieval',
    defaultEnabled: true,
    defaultOrder: 3,
    requires: ['queryType'],
    provides: ['hydeDoc'],
    skipWhen: NON_RAG_SKIP,
  },
  'multi-query': {
    id: 'multi-query',
    name: 'Multi-Query Expansion',
    description: 'Rewrite the query into multiple sub-queries from different angles',
    phase: 'pre-retrieval',
    defaultEnabled: true,
    defaultOrder: 4,
    requires: ['queryType'],
    provides: ['expandedQueries'],
    skipWhen: NON_RAG_SKIP,
  },
  'filter-build': {
    id: 'filter-build',
    name: 'Filter Construction',
    description: 'Extract tag, category, date, and type filters from the query',
    phase: 'pre-retrieval',
    defaultEnabled: true,
    defaultOrder: 5,
    requires: ['queryType'],
    provides: ['vectorFilter'],
    skipWhen: NON_RAG_SKIP,
  },
  'embedding': {
    id: 'embedding',
    name: 'Query + HyDE Embedding',
    description: 'Compute vector embeddings for the query, HyDE document, and expanded queries in parallel',
    phase: 'retrieval',
    defaultEnabled: true,
    defaultOrder: 6,
    requires: [],
    provides: ['queryVector', 'hydeVector', 'expandedVectors'],
    skipWhen: NON_RAG_SKIP,
  },
  'hybrid-search': {
    id: 'hybrid-search',
    name: 'Vector + BM25 Hybrid Search',
    description: 'Run Vectorize + BM25 searches in parallel, merge with RRF, including Agentic mode branch',
    phase: 'retrieval',
    defaultEnabled: true,
    defaultOrder: 7,
    requires: ['queryVector'],
    provides: ['candidateMatches', 'documents', 'retrievalScore'],
    skipWhen: NON_RAG_SKIP,
  },
  'cross-encoder': {
    id: 'cross-encoder',
    name: 'Cross-encoder Reranking',
    description: 'Rescore candidate documents using bge-reranker-base',
    phase: 'post-retrieval',
    defaultEnabled: true,
    defaultOrder: 8,
    requires: ['candidateMatches', 'documents'],
    provides: ['scoredCandidates'],
    skipWhen: NON_RAG_SKIP,
  },
  'mmr': {
    id: 'mmr',
    name: 'MMR Diversity Selection',
    description: 'Select top-N candidates from reranked results balancing relevance and diversity',
    phase: 'post-retrieval',
    defaultEnabled: true,
    defaultOrder: 9,
    requires: ['scoredCandidates', 'documents'],
    provides: ['rerankedMatches'],
    skipWhen: NON_RAG_SKIP,
  },
  'source-assembly': {
    id: 'source-assembly',
    name: 'Source Assembly',
    description: 'Apply popularity-based weighting, assemble sources list and context text',
    phase: 'post-retrieval',
    defaultEnabled: true,
    defaultOrder: 10,
    requires: ['rerankedMatches', 'documents'],
    provides: ['sources', 'context'],
    skipWhen: NON_RAG_SKIP,
  },
  'llm-generation': {
    id: 'llm-generation',
    name: 'LLM Answer Generation',
    description: 'Generate an answer using RAG context, including general-knowledge path and streaming mode',
    phase: 'generation',
    defaultEnabled: true,
    defaultOrder: 11,
    requires: [],
    provides: ['answer', 'rawAnswer', 'suggestedQuestions', 'parsedAnswer'],
  },
  'judge': {
    id: 'judge',
    name: 'Judge Quality Assessment',
    description: 'Evaluate answer groundedness and quality, inject disclaimer when needed',
    phase: 'evaluation',
    defaultEnabled: true,
    defaultOrder: 12,
    requires: ['answer', 'context'],
    provides: ['groundedness', 'quality'],
    skipWhen: GK_SQL_SKIP,
  },
  'self-reflection': {
    id: 'self-reflection',
    name: 'Self-Reflection Regeneration',
    description: 'Judge-driven answer regeneration with loopBack mechanism',
    phase: 'evaluation',
    defaultEnabled: true,
    defaultOrder: 13,
    requires: ['quality', 'groundedness'],
    provides: [],
    skipWhen: GK_SQL_SKIP,
  },
};

export function getStepById(id: StepId): PipelineStepMeta | undefined {
  return STEP_REGISTRY[id];
}

export function getDefaultStepConfigs(): Array<{ id: StepId; enabled: boolean; order: number }> {
  return (Object.values(STEP_REGISTRY) as PipelineStepMeta[]).map((s) => ({
    id: s.id,
    enabled: s.defaultEnabled,
    order: s.defaultOrder,
  }));
}
