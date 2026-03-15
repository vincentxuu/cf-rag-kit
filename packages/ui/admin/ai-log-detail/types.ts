// ============================================================
// Pipeline trace types — generic, not tied to any application
// ============================================================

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
      resolved_ids?: Record<string, unknown>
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
      plan?: {
        steps: Array<{ id: number; query: string; tool: string; depends_on: number[]; filters?: Record<string, unknown> }>
        execution_mode: string
      }
      steps?: Array<{ stepId: number; query: string; tool: string; result_count: number; duration_ms: number; error?: string }>
      execution_duration_ms?: number
      synthesis_duration_ms?: number
      total_duration_ms: number
      sources_count?: number
      adaptive_replan?: boolean
      adaptive_replan_info?: {
        trigger_step_id: number
        reason: string
        new_steps: Array<{ id: number; query: string; tool: string }>
      }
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

export type PipelineTrace = NonNullable<AILogDetail['pipeline_trace']>

export type PipelineKey = keyof AILogDetail['pipeline']

export type StageBreakdownItem = {
  prompt_tokens: number
  completion_tokens: number
  total_tokens: number
  model: string
  estimated: boolean
}

export type TokenBreakdown = NonNullable<NonNullable<AILogDetail['pipeline_trace']>['token_breakdown']>

// Cost provider for token cost calculation
export interface CostProvider {
  id: string
  name: string
  input_per_1m: number
  output_per_1m: number
}

export const DEFAULT_COST_PROVIDERS: CostProvider[] = [
  { id: 'cf-gemma-3-12b',         name: 'Cloudflare Gemma 3 12B',    input_per_1m: 0.345, output_per_1m: 0.556 },
  { id: 'openai-gpt-5-mini',      name: 'OpenAI GPT-5 mini',         input_per_1m: 0.25,  output_per_1m: 2.00  },
  { id: 'openai-gpt-5',           name: 'OpenAI GPT-5',              input_per_1m: 1.25,  output_per_1m: 10.00 },
  { id: 'google-gemini-3-flash',  name: 'Google Gemini 3 Flash',     input_per_1m: 0.50,  output_per_1m: 3.00  },
  { id: 'anthropic-claude-sonnet-46', name: 'Anthropic Claude Sonnet 4.6', input_per_1m: 3.00, output_per_1m: 15.00 },
]

// Tool selection trace — matches pipeline_trace.tool_selection
export interface ToolSelectionTraceData {
  selected_tool: string       // e.g. 'search_documents'
  alternative?: string        // alternative tool considered
  confidence?: number         // 0-1 confidence score
  reason?: string
}

// Source assembly trace — matches pipeline_trace.source_assembly
export interface SourceAssemblyTraceData {
  input_count: number
  selected_count: number
  popularity_weight?: number
  sources?: string[]
}
