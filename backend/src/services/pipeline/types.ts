import { Env, AIAskRequest, AIAskResponse, AISource, AIDocument, ParsedQuery, AIChatMessage } from '../../types';
import { CircuitBreaker } from '../../utils/circuit-breaker';

// Pipeline phases execute in fixed order
export type PipelinePhase = 'pre-retrieval' | 'retrieval' | 'post-retrieval' | 'generation' | 'evaluation';

export const PHASE_ORDER: PipelinePhase[] = ['pre-retrieval', 'retrieval', 'post-retrieval', 'generation', 'evaluation'];

// Step identifiers
export type StepId =
  | 'semantic-cache'
  | 'tool-selection'
  | 'text-to-sql'
  | 'hyde'
  | 'multi-query'
  | 'filter-build'
  | 'embedding'
  | 'hybrid-search'
  | 'cross-encoder'
  | 'mmr'
  | 'source-assembly'
  | 'llm-generation'
  | 'judge'
  | 'self-reflection';

// Conditional routing: skipWhen conditions
export interface SkipCondition {
  field: keyof PipelineContext;
  operator: 'eq' | 'neq' | 'in';
  value: unknown;
}

// Unified pipeline step interface
export interface PipelineStep {
  id: StepId;
  name: string;
  description: string;
  phase: PipelinePhase;
  defaultEnabled: boolean;
  defaultOrder: number;
  requires: Array<keyof PipelineContext>;
  provides: Array<keyof PipelineContext>;
  skipWhen?: SkipCondition[];
  execute(ctx: PipelineContext): Promise<PipelineContext>;
}

// Step metadata (without execute — used for registry and API responses)
export interface PipelineStepMeta {
  id: StepId;
  name: string;
  description: string;
  phase: PipelinePhase;
  defaultEnabled: boolean;
  defaultOrder: number;
  requires: Array<keyof PipelineContext>;
  provides: Array<keyof PipelineContext>;
  skipWhen?: SkipCondition[];
}

// Branching + Fusion
export interface BranchConfig {
  id: string;
  branches: StepId[][];
  fusionStep: StepId;
}

// Step configuration (stored in ai_config)
export interface PipelineStepConfig {
  id: StepId;
  enabled: boolean;
  order: number;
}

// Search result type
export interface SearchResult {
  id: string;
  score: number;
  metadata?: Record<string, unknown>;
}

// LLM response
export interface LLMResponse {
  response: string;
  usage?: { prompt_tokens: number; completion_tokens: number; total_tokens: number };
}

// Per-stage token tracking
export interface StageTokenUsage {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  model: string;
  estimated: boolean;
}

export interface PipelineTokenBreakdown {
  tool_selection?: StageTokenUsage;
  text_to_sql?: StageTokenUsage;
  hyde?: StageTokenUsage;
  multi_query?: StageTokenUsage;
  agentic_decisions?: Array<StageTokenUsage & { step: number }>;
  planning?: StageTokenUsage;
  synthesis?: StageTokenUsage;
  adaptive_replan?: StageTokenUsage;
  main_generation?: StageTokenUsage;
  self_reflection_regen?: StageTokenUsage;
  judge?: StageTokenUsage;
  judge_2nd?: StageTokenUsage;
}

// Pipeline configuration (loaded from ai_config)
export interface PipelineConfig {
  llm_model: string;
  simple_model: string;
  lightweight_model: string;
  max_results: number;
  list_response_limit: number;
  merge_top_k: number;
  min_rrf_score: number;
  min_rrf_score_filtered: number;
  min_vector_score: number;
  mmr_lambda: number;
  reranker_weight: number;
  popularity_weight: number;
  max_tokens_generation: number;
  max_tokens_gk: number;
  high_consumption_threshold: number;
  groundedness_disclaimer_low: number;
  groundedness_disclaimer_mid: number;
  groundedness_flag_threshold: number;
  judge_timeout_ms: number;
  judge_context_truncate: number;
  assistant_history_truncate: number;
  judge_regen_quality_max: number;
  self_reflection_min_length: number;
  chat_history_depth: number;
  cache_ttl: number;
  semantic_cache_enabled: boolean;
  semantic_cache_threshold: number;
  bm25_top_k: number;
  multi_query_count: number;
  max_output_length: number;
  system_prompt_leakage_patterns: string[];
  rag_strategy: string;
  agentic_max_steps: number;
  agentic_min_docs_to_answer: number;
  // Plan-and-Execute
  plan_execute_max_steps: number;
  plan_execute_min_entities: number;
  planning_timeout_ms: number;
  synthesis_timeout_ms: number;
  plan_step_timeout_ms: number;
  adaptive_plan_enabled: boolean;
  // Looping
  max_pipeline_loops: number;
  // Reranker relevance threshold filtering
  reranker_relevance_threshold: number;
  reranker_min_keep: number;
  // Tool selection confidence
  tool_confidence_threshold: number;
  // Pipeline timeouts
  pipeline_timeout_ms: number;
  embedding_timeout_ms: number;
  search_timeout_ms: number;
  generation_timeout_ms: number;
  hyde_timeout_ms: number;
  multi_query_timeout_ms: number;
  // Circuit Breaker
  circuit_breaker_threshold: number;
  circuit_breaker_reset_ms: number;
  // SQL target table (generic, configure per project)
  sqlTargetTable?: string;
}

// Retrieval method
export type RetrievalMethod = 'vector' | 'bm25' | 'hybrid';

// Multi-tool combination
export interface MultiToolStep {
  tool: string;
  purpose: string;
  query: string;
  params?: Record<string, unknown>;
}
export interface MultiToolPlan {
  steps: MultiToolStep[];
  execution_mode: 'parallel' | 'sequential';
}

// Agentic types
export type AgenticActionType = 'ANSWER' | 'RETRIEVE' | 'BROADEN' | 'SWITCH_TOOL' | 'DECOMPOSE' | 'VERIFY';
export interface AgenticAction { type: AgenticActionType; refinedQuery?: string; targetTool?: string; reason?: string; subQueries?: string[]; verifyQuery?: string; retrievalMethod?: RetrievalMethod; }
export interface AgenticStepTrace { step: number; type: AgenticActionType; refinedQuery?: string; targetTool?: string; reason?: string; subQueries?: string[]; verifyQuery?: string; }

// Token usage info (returned by methods, without model)
export interface TokenUsageInfo {
  prompt_tokens: number;
  completion_tokens: number;
  total_tokens: number;
  estimated: boolean;
}

// Subset of QueryService methods accessible by pipeline steps
export interface QueryServiceStepMethods {
  // Cache
  checkSemanticCache(queryVector: number[], threshold: number): Promise<AIAskResponse | null>;
  storeSemanticCache(vectorId: string, queryVector: number[], cacheKey: string): Promise<void>;
  hashQuery(query: string): string;
  // Query processing
  parseQueryWithLLM(
    query: string, llmModel: string, crags: string[], areas: string[], regions: string[],
    gatewayOptions?: { gateway: { id: string } }, promptTemplate?: string,
  ): Promise<{ result: ParsedQuery | null; usage?: TokenUsageInfo }>;
  generateHyDE(
    query: string, llmModel: string, gatewayOptions?: { gateway: { id: string } }, promptTemplate?: string,
  ): Promise<{ doc: string; usage?: TokenUsageInfo }>;
  generateMultipleQueries(
    query: string, count: number, model: string, gatewayOptions?: { gateway: { id: string } }, promptTemplate?: string,
  ): Promise<{ queries: string[]; usage?: TokenUsageInfo }>;
  // Filtering
  buildFiltersFromParsed(parsed: ParsedQuery): Promise<Record<string, unknown>>;
  isContextDependentQuery(query: string): boolean;
  extractTagFilter(query: string): string[];
  extractCategoryFilter(query: string): string | undefined;
  extractDateFilter(query: string): { from?: string; to?: string };
  // Search
  mergeResults(results: SearchResult[][], limit?: number): SearchResult[];
  searchBM25(query: string, topK: number): Promise<SearchResult[]>;
  agenticRetrieve(
    query: string, vectorFilter: Record<string, unknown>, cfg: PipelineConfig,
    steps: AgenticStepTrace[], agenticPromptTemplate?: string,
    decisionUsages?: Array<StageTokenUsage & { step: number }>,
  ): Promise<{ candidates: SearchResult[]; terminationReason: string }>;
  // Plan-and-Execute
  planQuery(
    query: string, cfg: PipelineConfig, crags: string[], areas: string[],
    promptTemplate?: string, gatewayOptions?: { gateway: { id: string } },
  ): Promise<{ plan: { steps: Array<{ id: number; query: string; tool: string; filters: Record<string, unknown>; depends_on: number[] }>; execution_mode: string } | null; failureReason?: 'timeout' | 'json_parse_error' | 'empty_steps'; usage?: TokenUsageInfo }>;
  executePlan(
    plan: { steps: Array<{ id: number; query: string; tool: string; filters: Record<string, unknown>; depends_on: number[] }>; execution_mode: string },
    cfg: PipelineConfig, gatewayOptions?: { gateway: { id: string } },
  ): Promise<{ results: Array<{ stepId: number; query: string; tool: string; candidates: SearchResult[]; documents: Map<string, { title: string; excerpt: string; url?: string }>; sqlContext?: string; durationMs: number; error?: string }>; adaptiveReplan: boolean; adaptiveReplanInfo?: { trigger_step_id: number; reason: string; new_steps: Array<{ id: number; query: string; tool: string; filters: Record<string, unknown>; depends_on: number[] }> } }>;
  synthesize(
    query: string,
    stepResults: Array<{ stepId: number; query: string; tool: string; candidates: SearchResult[]; documents: Map<string, { title: string; excerpt: string; url?: string }>; sqlContext?: string; durationMs: number; error?: string }>,
    cfg: PipelineConfig, promptTemplate?: string, gatewayOptions?: { gateway: { id: string } },
  ): Promise<{ context: string; sources: AISource[]; usage?: TokenUsageInfo }>;
  getDocuments(ids: string[]): Promise<Map<string, AIDocument>>;
  // Ranking
  applyMMR(candidates: SearchResult[], documents: Map<string, AIDocument>, lambda: number, k: number): SearchResult[];
  // Document processing
  extractTitle(doc: AIDocument): string;
  buildExcerpt(doc: AIDocument): string;
  buildUrl(doc: AIDocument): string | undefined;
  // Generation
  streamLLMGeneration(
    model: string, messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
    maxTokens: number, gatewayOptions: unknown, onToken: (token: string) => Promise<void>,
  ): Promise<string>;
  // Evaluation
  runJudge(
    query: string, context: string, response: string,
    opts?: { model?: string; timeoutMs?: number; contextTruncate?: number; promptTemplate?: string },
  ): Promise<{ groundedness: number | null; quality: number | null; rawResponse: string | null; contextChars: number; contextTruncated: boolean; usage?: TokenUsageInfo }>;
  // Logging
  logQuery(params: {
    userId: string | null; query: string; response: string; sources: AISource[];
    latencyMs: number; tokenCount: number | null; groundednessScore?: number | null;
    autoScore?: number | null; embeddingMs?: number | null; retrievalMs?: number | null;
    generationMs?: number | null; queryType?: string | null; modelUsed?: string | null;
    retrievalScore?: number | null; selfReflectionTriggered?: number | null;
    isHighConsumption?: boolean; cacheHit?: boolean; hydeTriggered?: boolean; pipelineTrace?: string;
  }): Promise<string>;
  flagResponse(queryLogId: string, reason: 'low_groundedness' | 'low_feedback' | 'score_discrepancy'): Promise<void>;
}

// Pipeline Context: shared context object across all steps
export interface PipelineContext {
  // Input
  env: Env;
  request: AIAskRequest;
  userId?: string;
  pipelineConfig: PipelineConfig;
  prompts: Record<string, string>;
  gatewayOptions?: { gateway: { id: string } };
  trace: Record<string, unknown>;
  tokenBreakdown: PipelineTokenBreakdown;
  queryService: QueryServiceStepMethods;
  startTime: number;

  // Cache
  cacheKey: string;
  cacheTtl: number;
  recentHistory: AIChatMessage[];
  isAnonymousNoHistory: boolean;
  earlyQueryVector: number[] | null;

  // Pre-retrieval outputs
  queryType?: 'simple' | 'complex' | 'general-knowledge' | 'sql' | 'hybrid' | 'clarification-needed' | 'multi-tool';
  effectiveLlmModel?: string;
  parsedQuery?: ParsedQuery | null;
  toolConfidence: number;             // Tool selection confidence score (default 1.0)
  fallbackEnabled: boolean;           // Whether empty-result fallback is enabled (default false)
  alternativeTool?: string;           // Fallback tool name (provided by LLM when confidence < 0.8)
  hydeDoc?: string;
  expandedQueries?: string[];
  vectorFilter?: Record<string, unknown>;
  queryVector?: number[];
  hydeVector?: number[] | null;
  expandedVectors?: number[][];

  // Text-to-SQL related (produced by tool-selection step)
  sqlTemplate?: string;
  sqlParams?: Record<string, unknown>;
  clarificationType?: 'intent' | 'missing-context';

  // Text-to-SQL step outputs (used in hybrid mode)
  sqlCandidates?: Array<Record<string, unknown>>;
  sqlContext?: string;

  // Document exclusion (generic — e.g. for "find similar" queries)
  excludeDocumentId?: string | null;
  referenceDocumentInfo?: string | null;

  // Retrieval outputs
  candidateMatches?: SearchResult[];
  documents?: Map<string, AIDocument>;
  retrievalScore?: number;

  // Post-retrieval outputs
  scoredCandidates?: SearchResult[];
  rerankedMatches?: Array<SearchResult & { finalScore: number }>;
  sources?: AISource[];
  context?: string;

  // Generation outputs
  rawAnswer?: string;
  answer?: string;
  suggestedQuestions?: string[];
  parsedAnswer?: string;

  // Evaluation outputs
  groundedness?: number | null;
  quality?: number | null;

  // Flow control
  earlyReturn?: AIAskResponse;    // Early exit set by a step (e.g. semantic-cache, text-to-sql, GK path)
  finalResponse?: AIAskResponse;  // Final response assembled by engine after normal pipeline completion
  streamingMode?: boolean;
  onToken?: (token: string) => Promise<void>;
  waitUntilCtx?: { waitUntil(promise: Promise<unknown>): void };

  // Personalization
  memorySummary?: string | null;
  activityContext?: string | null;
  expertiseLevel?: number | null;

  // Looping control
  loopCount: number;
  loopBack?: {
    targetPhase: PipelinePhase;
    reason: string;
  };

  // Branching control
  branchResults?: Map<string, Partial<PipelineContext>>;

  // Per-phase latency (aggregated by engine)
  phaseLatency?: {
    embeddingMs: number | null;
    retrievalMs: number | null;
    generationMs: number | null;
  };

  // Retrieval method
  retrievalMethod: RetrievalMethod;

  // Multi-tool
  multiToolPlan?: MultiToolPlan;

  // Plan-and-Execute
  strategyHint?: string;
  skipPostRetrieval?: boolean;

  // Auxiliary data
  popularityMap?: Map<string, number>;
  llmMessages?: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
  selfReflectionTriggered?: number;
  cannotAnswer?: boolean;

  // Timeouts and degradation
  abortSignal?: AbortSignal;           // Pipeline cancellation signal (on timeout or client disconnect)
  embeddingFailed?: boolean;           // Embedding timed out/failed; hybrid-search falls back to BM25 only
  degradedStages?: string[];           // List of step names that were degraded
  circuitBreaker?: CircuitBreaker;     // Circuit Breaker instance (steps use it to record success/failure)
}
