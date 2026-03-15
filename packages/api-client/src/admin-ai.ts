// Admin AI API client — fetch-based port of the nobodyclimb admin-ai module.
// No axios dependency; uses native fetch throughout.

const getBaseUrl = () =>
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL) ??
  'http://localhost:8787/api/v1'

function buildHeaders(token?: string): HeadersInit {
  const headers: HeadersInit = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

// ============================================
// Type Definitions
// ============================================

export interface AIDashboardData {
  total_queries: number
  queries_today: number
  avg_latency_ms: number | null
  success_rate: number | null
  total_tokens: number
  tokens_today: number
  queries_weekly: { day: string; count: number }[]
  tokens_weekly: { day: string; tokens: number }[]
  top_queries: { query: string; count: number }[]
  health: { status: 'healthy' | 'unhealthy' | 'unknown' }
}

export interface AIQueryLog {
  id: string
  user_id: string | null
  username: string | null
  display_name: string | null
  query: string
  latency_ms: number | null
  feedback_score: number | null
  created_at: string
  query_type: 'simple' | 'complex' | 'general-knowledge' | 'guardrails_blocked' | 'pipeline_timeout' | 'circuit_breaker_rejected' | null
  groundedness_score: number | null
  auto_score: number | null
  embedding_ms: number | null
  retrieval_ms: number | null
  generation_ms: number | null
  token_count: number | null
  is_high_consumption: number | null
  cache_hit: number | null
  hyde_triggered: number | null
}

export interface AILogsResponse {
  logs: AIQueryLog[]
  total: number
  page: number
  limit: number
}

// ============================================
// AI Log Detail (structured pipeline view)
// ============================================

interface PipelineStageBase {
  service: string
  description?: string
  skipped: boolean
}

export interface AILogDetail {
  id: string
  query: string
  response: string | null
  sources: Array<{ title?: string; type?: string; score?: number }>
  user: { id: string | null; username: string | null; display_name: string | null }
  created_at: string
  latency: {
    total_ms: number | null
    embedding_ms: number | null
    retrieval_ms: number | null
    generation_ms: number | null
  }
  quality: {
    groundedness_score: number | null
    auto_score: number | null
    feedback_score: number | null
    feedback_text: string | null
    flags: Array<{ type: string; is_reviewed: boolean; created_at: string }>
  }
  pipeline: {
    guardrails_input: PipelineStageBase
    cache: PipelineStageBase & { hit: boolean; cache_type?: 'kv' | 'semantic' }
    quota_check: PipelineStageBase
    query_parsing: PipelineStageBase & { query_type: string | null }
    text_to_sql: PipelineStageBase & { path: string | null; candidate_count: number | null }
    hyde: PipelineStageBase & { triggered: boolean }
    filter: PipelineStageBase & Record<string, unknown>
    embedding: PipelineStageBase & { duration_ms: number | null }
    retrieval: PipelineStageBase & { duration_ms: number | null; top_score: number | null; doc_count: number | null }
    generation: PipelineStageBase & { model: string | null; duration_ms: number | null; token_count: number | null; is_high_consumption: boolean }
    self_reflection: PipelineStageBase & { triggered: boolean }
    judge: PipelineStageBase & { groundedness_score: number | null; auto_score: number | null; raw_scores?: Record<string, number>; criteria?: string[] }
    guardrails_output: PipelineStageBase
    memory_extraction: PipelineStageBase
  }
  pipeline_trace: {
    guardrails_input?: {
      passed: boolean
      checks_run: string[]
      triggered_check: string | null
      triggered_keyword: string | null
      query_length: number
      blocklist_size: number
    }
    quota_check?: {
      rank: string
      daily_ai_used: number
      daily_ai_limit: number
      estimated_tokens: number
      result: 'passed' | 'admin_bypass'
    }
    query_parsing?: {
      tool: string
      query_type: string
      alternatives: string[]
      params: Record<string, unknown>
      fallback_used?: boolean
      confidence?: number
      retrieval_method?: string
    }
    text_to_sql?: {
      path?: string | null
      candidate_count?: number | null
      context_preview?: string | null
      candidates?: Array<{
        name: string
        grade?: string | null
        route_type?: string | null
        crag_name?: string | null
        bolt_count?: number | null
        height?: number | null
        description?: string | null
      }>
    }
    tool_selection?: {
      selected_tool: string
      confidence: number
      alternative?: string
      fallback?: {
        triggered: boolean
        from_tool?: string
        to_tool?: string
        reason?: string
      }
    }
    cache?: {
      type: 'kv' | 'semantic'
    }
    filter?: {
      applied: Record<string, unknown>
      source: string
      history_supplemented?: boolean
      matched_texts?: Record<string, string>
      resolved_ids?: { area_id?: string; crag_id?: string | string[] }
    }
    hyde?: {
      document: string
    }
    multi_query?: {
      queries: string[]
    }
    retrieval?: {
      retrieval_method?: string
      paths: string[]
      path_counts?: Record<string, number>
      path_results?: Record<string, Array<{ id: string; score: number; name?: string }>>
      bm25_fts_query?: string | null
      candidates_before_filter: number
      candidates_after_filter: number
      crag_fallback: boolean
      crag_fallback_stage?: 'grade' | null
      reranker_used?: boolean
      rrf?: {
        paths_count: number
        merged_count: number
        min_score_threshold: number
        after_threshold_count: number
      }
      crag_fallback_detail?: {
        trigger_reason: string
        retries: Array<{ removed_filter: string; candidates_after: number }>
      } | null
      reranker?: {
        input_count?: number
        top_scores?: Array<{ title: string; score: number }>
        skipped_reason?: string
      }
    }
    generation?: {
      context_doc_count: number
      personalized: boolean
      regen_triggered: boolean
      ability_level?: number | null
      memory_summary_length?: number
      suggested_questions?: string[]
      context_doc_titles?: string[]
      prompt_template?: 'personalized' | 'default'
      memory_summary_preview?: string | null
    }
    embedding?: {
      early_vector_reused: boolean
      hyde_embedded: boolean
      expanded_count: number
      skipped?: boolean
      reason?: string
    }
    self_reflection?: {
      original_quality: number | null
      original_groundedness: number | null
      regen_quality: number | null
      regen_groundedness: number | null
      regen_accepted: boolean
      first_judge_quality?: number | null
      first_judge_groundedness?: number | null
      regen_reason?: 'quality_below_threshold' | 'groundedness_below_threshold' | 'both'
      second_judge_quality?: number | null
      second_judge_groundedness?: number | null
      acceptance_reason?: 'regen_accepted' | 'original_kept'
    }
    guardrails_output?: {
      original_length: number
      output_length: number
      system_prompt_leaked: boolean
      pii_count: number
      truncated: boolean
    }
    memory_extraction?: {
      triggered: boolean
      async: boolean
      reason?: string
    }
    agentic?: {
      steps: Array<{
        step: number; type: string; refinedQuery?: string; docs_retrieved?: number
        targetTool?: string; reason?: string
        subQueries?: string[]; verifyQuery?: string
      }>
      total_paths: number
      final_doc_count: number
      termination_reason?: 'enough_docs' | 'max_steps' | 'no_improvement'
    }
    plan_execute?: {
      strategy: string
      planning_duration_ms: number
      plan?: { steps: Array<{ id: number; query: string; tool: string; depends_on: number[]; filters?: Record<string, unknown> }>; execution_mode: string }
      steps?: Array<{ stepId: number; query: string; tool: string; result_count: number; duration_ms: number; error?: string }>
      execution_duration_ms?: number
      synthesis_duration_ms?: number
      total_duration_ms: number
      sources_count?: number
      adaptive_replan?: boolean
      adaptive_replan_info?: { trigger_step_id: number; reason: string; new_steps: Array<{ id: number; query: string; tool: string }> }
      plan_fallback?: { reason: string; target: string; step_count?: number; min_required?: number; error?: string }
    }
    multi_tool?: {
      steps?: Array<{ stepId: number; query: string; tool: string; result_count: number; duration_ms: number; error?: string }>
      execution_mode?: string
      total_duration_ms?: number
      sources_count?: number
      fallback?: boolean
      error?: string
    }
    token_breakdown?: {
      tool_selection?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      text_to_sql?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      hyde?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      multi_query?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      agentic_decisions?: Array<{ step: number; prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }>
      planning?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      synthesis?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      adaptive_replan?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      main_generation?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      self_reflection_regen?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      judge?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
      judge_2nd?: { prompt_tokens: number; completion_tokens: number; total_tokens: number; model: string; estimated: boolean }
    }
    mmr_selection?: {
      lambda: number
      input_count: number
      selected_count: number
      popularity_weight: number
      top_selected?: Array<{ title: string; relevance_score: number; popularity_score: number; final_score: number }>
    }
    judge_detail?: {
      criteria: string[]
      raw_scores: Record<string, number>
    }
    degraded?: boolean
    degraded_stages?: string[]
    circuit_breaker?: {
      state: 'closed' | 'open' | 'half-open'
      failures: number
      action: 'allow' | 'reject' | 'probe'
    }
    pipeline_execution?: Array<{
      step: string
      status: string
      duration_ms?: number
      timeout?: boolean
      skipped?: boolean
      error?: string
    }>
  } | null
}

export interface AIKnowledgeSource {
  type: 'route' | 'crag'
  label: string
  total: number
  indexed: number
  last_indexed_at: string | null
}

export interface AIPrompt {
  id: string
  name: string
  version: number
  content?: string
  variables?: string
  status: 'draft' | 'active' | 'archived'
  created_at: string
  updated_at: string
}

export interface AIPromptDefault {
  name: string
  label: string
  content: string
  variables: string[]
}

export interface AIStats {
  total_queries: number
  total_tokens: number
  cache_hits: number
  avg_tokens: number
  total_prompt_tokens: number
  total_completion_tokens: number
  trace_count: number
  by_type: { simple: number; complex: number; general: number; blocked: number }
}

export interface CostProvider {
  id: string
  name: string
  input_per_1m: number
  output_per_1m: number
}

export interface UserRankDetail {
  user_id: string
  score: number
  rank_id: string
  rank_display_name: string
  rank_override_id: string | null
  daily_ai_used: number
  daily_ai_limit: number
  last_reset_date: string
  last_score_calculated_at: string | null
  updated_at: string
  score_breakdown: {
    biography_fields: number
    biography_bucket_list: number
    biography_public: number
    core_stories: number
    one_liners: number
    stories: number
    route_ascents: number
    bucket_list_items: number
    bucket_list_completed: number
    total: number
  }
}

export type AdminRankId = 'foothill' | 'wall' | 'ridge' | 'summit'

export interface PipelineStepInfo {
  id: string
  name: string
  description: string
  phase: 'pre-retrieval' | 'retrieval' | 'post-retrieval' | 'generation' | 'evaluation'
  enabled: boolean
  order: number
  requires: string[]
  provides: string[]
  skipWhen: Array<{ field: string; operator: string; value: unknown }>
}

export interface PipelineStepUpdate {
  id: string
  enabled: boolean
  order: number
}

export interface MetricsDailyLatency {
  embedding_p50: number | null
  embedding_p95: number | null
  retrieval_p50: number | null
  retrieval_p95: number | null
  generation_p50: number | null
  generation_p95: number | null
  total_p50: number | null
  total_p95: number | null
}

export interface MetricsDailyQuality {
  avg_groundedness: number | null
  avg_auto_score: number | null
  avg_feedback_score: number | null
}

export interface MetricsDailyCache {
  hit_rate: number
  kv_hits: number
  semantic_hits: number
  misses: number
}

export interface MetricsDaily {
  date: string
  query_count: number
  latency: MetricsDailyLatency
  quality: MetricsDailyQuality
  cache: MetricsDailyCache
  query_types: Record<string, number>
  anomalies: string[]
}

export interface MetricsSummary {
  total_queries: number
  avg_latency_ms: number | null
  avg_groundedness: number | null
  cache_hit_rate: number | null
}

export interface MetricsResponse {
  range: string
  daily: MetricsDaily[]
  summary: MetricsSummary
}

export type MetricsRange = '7d' | '30d' | '90d'

// ============================================
// API Functions
// ============================================

export async function getAIDashboard(token?: string): Promise<AIDashboardData> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/dashboard`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIDashboard failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAILogs(
  params: {
    page?: number
    limit?: number
    from?: string
    to?: string
    feedback_min?: number
    feedback_max?: number
    query_type?: string
    search?: string
    user_id?: string
  },
  token?: string
): Promise<AILogsResponse> {
  const query = new URLSearchParams()
  if (params.page) query.set('page', String(params.page))
  if (params.limit) query.set('limit', String(params.limit))
  if (params.from) query.set('from', params.from)
  if (params.to) query.set('to', params.to)
  if (params.feedback_min !== undefined) query.set('feedback_min', String(params.feedback_min))
  if (params.feedback_max !== undefined) query.set('feedback_max', String(params.feedback_max))
  if (params.query_type) query.set('query_type', params.query_type)
  if (params.search) query.set('search', params.search)
  if (params.user_id) query.set('user_id', params.user_id)
  const res = await fetch(`${getBaseUrl()}/admin/ai/logs?${query.toString()}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAILogs failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAILogDetail(id: string, token?: string): Promise<AILogDetail> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/logs/${id}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAILogDetail failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAIKnowledge(token?: string): Promise<{ sources: AIKnowledgeSource[] }> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/knowledge`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIKnowledge failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAIPromptDefaults(token?: string): Promise<AIPromptDefault[]> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts/defaults`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIPromptDefaults failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAIPromptsByName(name: string, token?: string): Promise<AIPrompt[]> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts?name=${encodeURIComponent(name)}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIPromptsByName failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAIPrompts(token?: string): Promise<AIPrompt[]> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIPrompts failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAIPrompt(id: string, token?: string): Promise<AIPrompt> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts/${id}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIPrompt failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function createAIPrompt(
  promptData: {
    name: string
    content: string
    variables?: string[]
    status?: 'draft' | 'active' | 'archived'
  },
  token?: string
): Promise<{ id: string }> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts`, {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify(promptData),
  })
  if (!res.ok) throw new Error(`createAIPrompt failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function updateAIPrompt(
  id: string,
  promptData: { content?: string; variables?: string[]; status?: 'draft' | 'active' | 'archived' },
  token?: string
): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts/${id}`, {
    method: 'PUT',
    headers: buildHeaders(token),
    body: JSON.stringify(promptData),
  })
  if (!res.ok) throw new Error(`updateAIPrompt failed: ${res.status}`)
}

export async function deleteAIPrompt(id: string, token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/prompts/${id}`, {
    method: 'DELETE',
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`deleteAIPrompt failed: ${res.status}`)
}

export async function getAIStats(params: { from: string; to: string }, token?: string): Promise<AIStats> {
  const query = new URLSearchParams({ from: params.from, to: params.to })
  const res = await fetch(`${getBaseUrl()}/admin/ai/stats?${query.toString()}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIStats failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getAIConfig(token?: string): Promise<Record<string, string>> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/config`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIConfig failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function updateAIConfig(config: Record<string, string>, token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/config`, {
    method: 'PUT',
    headers: buildHeaders(token),
    body: JSON.stringify(config),
  })
  if (!res.ok) throw new Error(`updateAIConfig failed: ${res.status}`)
}

// ============================================
// User Rank Management
// ============================================

export async function getUserRankDetail(userId: string, token?: string): Promise<UserRankDetail> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/users/${userId}/rank`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getUserRankDetail failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function recalculateUserRank(userId: string, token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/recalculate-ranks`, {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ user_id: userId }),
  })
  if (!res.ok) throw new Error(`recalculateUserRank failed: ${res.status}`)
}

export async function overrideUserRank(userId: string, rank: AdminRankId | null, token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/users/${userId}/rank-override`, {
    method: 'PUT',
    headers: buildHeaders(token),
    body: JSON.stringify({ rank }),
  })
  if (!res.ok) throw new Error(`overrideUserRank failed: ${res.status}`)
}

// ============================================
// Pipeline Steps Management
// ============================================

export async function getPipelineSteps(token?: string): Promise<PipelineStepInfo[]> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/pipeline-steps`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getPipelineSteps failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function updatePipelineSteps(steps: PipelineStepUpdate[], token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/admin/ai/pipeline-steps`, {
    method: 'PUT',
    headers: buildHeaders(token),
    body: JSON.stringify({ steps }),
  })
  if (!res.ok) throw new Error(`updatePipelineSteps failed: ${res.status}`)
}

// ============================================
// Metrics Trend Analysis
// ============================================

export async function getAIMetrics(period?: string, token?: string): Promise<MetricsResponse> {
  const range = period ?? '7d'
  const res = await fetch(`${getBaseUrl()}/admin/ai/metrics?range=${range}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getAIMetrics failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}
