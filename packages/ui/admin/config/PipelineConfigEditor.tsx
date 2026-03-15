'use client'

import React, { useState, useEffect, useCallback, useMemo } from 'react'
import { Loader2, Save, CheckCircle, GripVertical, AlertTriangle, RotateCcw } from 'lucide-react'

// ============================================
// Types
// ============================================

export interface ConfigField {
  key: string
  label: string
  placeholder: string
  hint: string
}

export interface TabConfig {
  id: string
  label: string
  sections: { title: string; desc: string; fields: ConfigField[] }[]
  guardrails?: GuardrailConfig[]
}

export interface GuardrailConfig {
  key: string
  label: string
  desc: string
}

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

// ============================================
// Default configuration tabs
// ============================================

export const DEFAULT_CONFIG_TABS: TabConfig[] = [
  {
    id: 'models',
    label: 'Models',
    sections: [
      {
        title: 'Model Configuration',
        desc: 'AI models used at each pipeline stage — changes take effect immediately',
        fields: [
          { key: 'llm_model', label: 'Complex Query Model', placeholder: '@cf/google/gemma-3-12b-it', hint: 'Primary generation model for complex queries (Stage: LLM Generation)' },
          { key: 'simple_model', label: 'Simple Query Model', placeholder: '@cf/meta/llama-3.1-8b-instruct', hint: 'Lightweight generation model for simple queries — faster' },
          { key: 'lightweight_model', label: 'Lightweight Model', placeholder: '@cf/meta/llama-3.1-8b-instruct', hint: 'Used for Judge evaluation and general-knowledge responses' },
          { key: 'embedding_model', label: 'Embedding Model', placeholder: '@cf/baai/bge-m3', hint: 'Text-to-vector model — changing this requires re-indexing all documents' },
          { key: 'contextual_rag_model', label: 'Contextual RAG Model', placeholder: '@cf/meta/llama-3.1-8b-instruct', hint: 'Lightweight LLM for generating semantic summaries during indexing (Contextual RAG)' },
        ],
      },
    ],
  },
  {
    id: 'search',
    label: 'Search & Ranking',
    sections: [
      {
        title: 'Search & Retrieval',
        desc: 'Vectorize candidate pool size, RRF merge threshold, and number of docs passed to LLM',
        fields: [
          { key: 'max_results', label: 'Final Doc Count', placeholder: '5', hint: 'Number of docs passed to LLM after MMR selection (1–20)' },
          { key: 'list_response_limit', label: 'List Output Limit', placeholder: '10', hint: 'Maximum rows returned for SQL list / table queries (3–50)' },
          { key: 'merge_top_k', label: 'Vectorize Candidate Pool', placeholder: '10', hint: 'Candidates per Vectorize search path (5–50)' },
          { key: 'bm25_top_k', label: 'BM25 Candidate Count', placeholder: '10', hint: 'BM25 full-text search candidates per query (5–50), merged with vector path via RRF' },
          { key: 'multi_query_count', label: 'Multi-Query Sub-Query Count', placeholder: '3', hint: 'Expand complex queries into N angle sub-queries (1–5)' },
          { key: 'min_rrf_score', label: 'RRF Threshold (no filter)', placeholder: '0.005', hint: 'Filter out low-scoring docs when no metadata filter applied (0–1)' },
          { key: 'min_rrf_score_filtered', label: 'RRF Threshold (with filter)', placeholder: '0.002', hint: 'Relaxed threshold when metadata filter is applied (0–1)' },
          { key: 'min_vector_score', label: 'Vector Score Threshold', placeholder: '0.5', hint: 'Cosine similarity threshold for semantic search endpoint (0–1)' },
        ],
      },
      {
        title: 'Ranking & Diversity',
        desc: 'MMR diversity, cross-encoder weight and popularity score blend',
        fields: [
          { key: 'mmr_lambda', label: 'MMR Lambda', placeholder: '0.6', hint: 'Higher = more relevance-focused, lower = more diverse results (0.0–1.0)' },
          { key: 'reranker_weight', label: 'Cross-Encoder Weight', placeholder: '0.7', hint: 'Relative weight of cross-encoder reranker score in final blend' },
          { key: 'popularity_weight', label: 'Popularity Weight', placeholder: '0.3', hint: 'Weight based on document popularity (e.g. view count)' },
          { key: 'reranker_relevance_threshold', label: 'Reranker Relevance Threshold', placeholder: '0.3', hint: 'Drop documents with reranker score below this value (0–1)' },
          { key: 'reranker_min_keep', label: 'Reranker Min Keep', placeholder: '2', hint: 'Always keep the top N documents even if all fall below threshold (1–20)' },
        ],
      },
      {
        title: 'Tool Selection Confidence',
        desc: 'Confidence threshold for LLM tool selection — low-confidence queries fall back to general knowledge',
        fields: [
          { key: 'tool_confidence_threshold', label: 'Confidence Threshold', placeholder: '0.7', hint: 'Tool confidence below this triggers general_knowledge fallback (0–1)' },
        ],
      },
    ],
  },
  {
    id: 'quality',
    label: 'Quality & Tokens',
    sections: [
      {
        title: 'Token Limits',
        desc: 'Max output tokens per LLM call — affects response length and cost',
        fields: [
          { key: 'max_tokens_generation', label: 'Generation Max Tokens', placeholder: '800', hint: 'Primary generation and self-reflection regeneration (200–2000)' },
          { key: 'max_tokens_gk', label: 'General Knowledge Max Tokens', placeholder: '600', hint: 'Max tokens for general-knowledge path (no RAG) (200–2000)' },
          { key: 'high_consumption_threshold', label: 'High Consumption Threshold (tokens)', placeholder: '1000', hint: 'Requests above this token count are flagged as high consumption' },
        ],
      },
      {
        title: 'Quality Thresholds',
        desc: 'Groundedness scores control disclaimer injection and auto-flagging for review',
        fields: [
          { key: 'groundedness_disclaimer_low', label: 'Strong Warning Threshold', placeholder: '0.6', hint: 'Groundedness below this injects a strong warning (0–1)' },
          { key: 'groundedness_disclaimer_mid', label: 'Soft Warning Threshold', placeholder: '0.8', hint: 'Groundedness below this injects a soft reminder (should be > strong threshold)' },
          { key: 'groundedness_flag_threshold', label: 'Auto-Review Threshold', placeholder: '0.5', hint: 'Groundedness below this auto-flags the response for human review' },
        ],
      },
      {
        title: 'Judge Settings',
        desc: 'Timeout, context truncation, and quality threshold for judge-driven regeneration',
        fields: [
          { key: 'judge_timeout_ms', label: 'Judge Timeout (ms)', placeholder: '8000', hint: 'Judge LLM call timeout — skips scoring if exceeded (1000–30000)' },
          { key: 'judge_context_truncate', label: 'Context Truncation (chars)', placeholder: '2000', hint: 'Max characters of context passed to Judge LLM (200–3000)' },
          { key: 'judge_regen_quality_max', label: 'Regen Trigger Threshold', placeholder: '2', hint: 'Judge quality at or below this triggers regeneration (1=very poor … 4=excellent)' },
        ],
      },
      {
        title: 'Self-Reflection Settings',
        desc: 'Minimum response length to trigger self-reflection evaluation',
        fields: [
          { key: 'self_reflection_min_length', label: 'Min Trigger Length (chars)', placeholder: '50', hint: 'Skip self-reflection if response is shorter than this (10–500)' },
        ],
      },
    ],
  },
  {
    id: 'chat',
    label: 'Chat & Cache',
    sections: [
      {
        title: 'Chat & Cache',
        desc: 'Multi-turn chat history depth and KV cache TTL',
        fields: [
          { key: 'chat_history_depth', label: 'Chat History Depth (messages)', placeholder: '6', hint: 'Number of recent messages passed to LLM (2 messages = 1 turn) (2–20)' },
          { key: 'assistant_history_truncate', label: 'Assistant History Truncation (chars)', placeholder: '500', hint: 'Truncate historical assistant messages before passing to LLM (100–2000)' },
          { key: 'cache_ttl', label: 'Cache TTL (seconds)', placeholder: '3600', hint: 'KV cache lifetime for identical queries — default 1 hour (60–86400)' },
        ],
      },
      {
        title: 'Semantic Cache',
        desc: 'Use vector similarity to cache semantically similar questions and skip full RAG pipeline',
        fields: [
          { key: 'semantic_cache_enabled', label: 'Enable Semantic Cache', placeholder: '0', hint: '0 = disabled, 1 = enabled' },
          { key: 'semantic_cache_threshold', label: 'Similarity Threshold', placeholder: '0.95', hint: 'Cosine similarity above this is treated as the same question (0.80–1.00)' },
        ],
      },
    ],
  },
  {
    id: 'agentic',
    label: 'Agentic Mode',
    sections: [
      {
        title: 'Agentic Mode',
        desc: 'Multi-round dynamic search mode — LLM decides whether to perform additional searches',
        fields: [
          { key: 'rag_strategy', label: 'RAG Strategy', placeholder: 'baseline', hint: 'baseline = single-round; agentic = multi-round; plan-execute = subtask planning; auto = adaptive' },
          { key: 'agentic_max_steps', label: 'Max Search Rounds', placeholder: '3', hint: 'Max additional searches per agentic loop (1–5)' },
          { key: 'agentic_min_docs_to_answer', label: 'Early-Stop Document Count', placeholder: '3', hint: 'Stop the loop early when this many docs are accumulated (1–10)' },
        ],
      },
    ],
  },
  {
    id: 'plan_execute',
    label: 'Plan & Execute',
    sections: [
      {
        title: 'Plan-and-Execute Mode',
        desc: 'Decompose complex queries into subtasks, retrieve independently, then synthesize',
        fields: [
          { key: 'plan_execute_max_steps', label: 'Max Subtasks', placeholder: '4', hint: 'Max subtasks the planning LLM may generate (1–8)' },
          { key: 'plan_execute_min_entities', label: 'Auto Min Entities', placeholder: '2', hint: 'In auto mode: fall back to agentic if fewer subtasks than this (1–5)' },
          { key: 'planning_timeout_ms', label: 'Planning Timeout (ms)', placeholder: '8000', hint: 'Planning LLM timeout — falls back to agentic on timeout (3000–15000)' },
          { key: 'plan_step_timeout_ms', label: 'Step Timeout (ms)', placeholder: '5000', hint: 'Per-subtask timeout (embedding + search) (2000–10000)' },
          { key: 'synthesis_timeout_ms', label: 'Synthesis Timeout (ms)', placeholder: '8000', hint: 'Synthesis LLM timeout — falls back to concatenated context (3000–15000)' },
          { key: 'adaptive_plan_enabled', label: 'Enable Adaptive Replan', placeholder: '1', hint: '0 = disabled, 1 = enabled; auto-replans when a subtask returns no results' },
        ],
      },
    ],
  },
  {
    id: 'timeout',
    label: 'Timeouts & Circuit Breaker',
    sections: [
      {
        title: 'Pipeline Timeouts',
        desc: 'Per-stage timeouts — stages degrade gracefully on timeout',
        fields: [
          { key: 'pipeline_timeout_ms', label: 'Pipeline Total Timeout (ms)', placeholder: '40000', hint: 'Overall pipeline max execution time — returns 408 on timeout (5000–60000)' },
          { key: 'embedding_timeout_ms', label: 'Embedding Timeout (ms)', placeholder: '3000', hint: 'Embedding timeout — falls back to BM25-only search (1000–10000)' },
          { key: 'search_timeout_ms', label: 'Search Timeout (ms)', placeholder: '4000', hint: 'Hybrid search timeout (1000–15000)' },
          { key: 'generation_timeout_ms', label: 'LLM Generation Timeout (ms)', placeholder: '18000', hint: 'LLM answer generation timeout — returns timeout error, skips evaluation (3000–30000)' },
          { key: 'hyde_timeout_ms', label: 'HyDE Timeout (ms)', placeholder: '5000', hint: 'HyDE document generation timeout — skips HyDE, uses original query (1000–10000)' },
          { key: 'multi_query_timeout_ms', label: 'Multi-Query Timeout (ms)', placeholder: '5000', hint: 'Multi-query expansion timeout — skips expansion, uses original query (1000–10000)' },
        ],
      },
      {
        title: 'Circuit Breaker',
        desc: 'Auto-trip on consecutive AI failures — auto-recover after cooldown period',
        fields: [
          { key: 'circuit_breaker_threshold', label: 'Trip Threshold (failures)', placeholder: '5', hint: 'Consecutive failures to trip the circuit breaker (2–20)' },
          { key: 'circuit_breaker_reset_ms', label: 'Cooldown Period (ms)', placeholder: '30000', hint: 'Time in Open state before attempting half-open probe (5000–120000)' },
        ],
      },
    ],
  },
  {
    id: 'guardrails',
    label: 'Guardrails',
    sections: [
      {
        title: 'Guardrails',
        desc: 'Output truncation limit — other rules managed via custom blocklists below',
        fields: [
          { key: 'max_output_length', label: 'Max Output Length (chars)', placeholder: '3000', hint: 'Auto-truncate responses exceeding this length (500–10000)' },
        ],
      },
    ],
    guardrails: [
      { key: 'prompt_injection_keywords', label: 'Input Guardrail: Prompt Injection Keywords', desc: 'Inputs containing these keywords are rejected (case-insensitive)' },
      { key: 'jailbreak_patterns', label: 'Input Guardrail: Jailbreak Patterns', desc: 'Detect role-play and bypass attempts (case-insensitive)' },
      { key: 'system_prompt_leakage_patterns', label: 'Output Guardrail: System Prompt Leakage', desc: 'Replace entire response if these patterns appear in output' },
      { key: 'input_blocklist', label: 'Input Guardrail: Custom Blocklist', desc: 'Additional custom blocked terms for your use case' },
    ],
  },
]

// ============================================
// GuardrailTagInput
// ============================================

function GuardrailTagInput({
  label,
  desc,
  configKey,
  tags,
  onChange,
}: {
  label: string
  desc: string
  configKey: string
  tags: string[]
  onChange: (_tags: string[]) => void
}) {
  const [input, setInput] = useState('')

  const addTag = (text: string) => {
    const trimmed = text.trim()
    if (trimmed && !tags.includes(trimmed)) {
      onChange([...tags, trimmed])
    }
  }

  const removeTag = (index: number) => {
    onChange(tags.filter((_, i) => i !== index))
  }

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault()
      addTag(input)
      setInput('')
    }
  }

  const handlePaste = (e: React.ClipboardEvent<HTMLInputElement>) => {
    const text = e.clipboardData.getData('text')
    if (text.includes('\n')) {
      e.preventDefault()
      const lines = text.split('\n').map((s) => s.trim()).filter(Boolean)
      const newTags = [...tags]
      for (const line of lines) {
        if (!newTags.includes(line)) newTags.push(line)
      }
      onChange(newTags)
      setInput('')
    }
  }

  return (
    <div className="rounded-xl border border-gray-200 bg-white overflow-hidden">
      <div className="border-b border-gray-100 px-5 py-4">
        <h2 className="text-sm font-semibold text-gray-900">{label}</h2>
        <p className="mt-0.5 text-xs text-gray-400">{desc}</p>
      </div>
      <div className="px-5 py-4 space-y-3">
        {tags.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tags.map((tag, i) => (
              <span
                key={`${tag}-${i}`}
                className="inline-flex items-center gap-1 rounded-md bg-gray-50 border border-gray-200 px-2 py-1 font-mono text-xs text-gray-700"
              >
                {tag}
                <button
                  onClick={() => removeTag(i)}
                  className="ml-0.5 text-gray-300 hover:text-red-500 transition-colors"
                  aria-label={`Remove ${tag}`}
                >
                  &times;
                </button>
              </span>
            ))}
          </div>
        )}

        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          placeholder="Type a keyword and press Enter — supports multi-line paste"
          className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400 focus:ring-1 focus:ring-gray-400 transition-colors font-mono"
        />

        <div className="flex items-center gap-3">
          <p className="font-mono text-[10px] text-gray-300 bg-gray-50 rounded px-1 py-0.5 inline-block">
            {configKey}
          </p>
          <p className="text-xs text-gray-400">
            {tags.length} item{tags.length !== 1 ? 's' : ''}
          </p>
        </div>
      </div>
    </div>
  )
}

// ============================================
// TabPanel
// ============================================

function parseTagList(json: string): string[] {
  try {
    const arr = JSON.parse(json) as string[]
    return Array.isArray(arr) ? arr : []
  } catch {
    return []
  }
}

function getTabKeys(tab: TabConfig): string[] {
  const keys: string[] = []
  for (const section of tab.sections) {
    for (const field of section.fields) {
      keys.push(field.key)
    }
  }
  if (tab.guardrails) {
    for (const g of tab.guardrails) {
      keys.push(g.key)
    }
  }
  return keys
}

function TabPanel({
  tab,
  config,
  onSave,
}: {
  tab: TabConfig
  config: Record<string, string>
  onSave: (payload: Record<string, string>) => Promise<void>
}) {
  const [values, setValues] = useState<Record<string, string>>({})
  const [saved, setSaved] = useState(false)
  const [isPending, setIsPending] = useState(false)

  useEffect(() => {
    const tabKeys = getTabKeys(tab)
    const initial: Record<string, string> = {}
    for (const key of tabKeys) {
      if (config[key] !== undefined) initial[key] = config[key]
    }
    setValues(initial)
  }, [config, tab])

  const handleSave = useCallback(async () => {
    const tabKeys = getTabKeys(tab)
    const payload: Record<string, string> = {}
    for (const key of tabKeys) {
      if (values[key] !== undefined) payload[key] = values[key]
    }
    setIsPending(true)
    try {
      await onSave(payload)
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } finally {
      setIsPending(false)
    }
  }, [tab, values, onSave])

  return (
    <div className="space-y-6">
      {tab.sections.map((section) => (
        <div key={section.title} className="rounded-xl border border-gray-200 bg-white overflow-hidden">
          <div className="border-b border-gray-100 px-5 py-4">
            <h2 className="text-sm font-semibold text-gray-900">{section.title}</h2>
            <p className="mt-0.5 text-xs text-gray-400">{section.desc}</p>
          </div>
          <div className="divide-y divide-gray-100">
            {section.fields.map((field) => (
              <div key={field.key} className="flex items-start gap-6 px-5 py-4">
                <div className="w-40 shrink-0 pt-1.5">
                  <label className="text-sm font-medium text-gray-700">{field.label}</label>
                  <p className="mt-0.5 text-xs text-gray-400 leading-snug">{field.hint}</p>
                  <p className="mt-1.5 font-mono text-[10px] text-gray-300 bg-gray-50 rounded px-1 py-0.5 inline-block">
                    {field.key}
                  </p>
                </div>
                <div className="flex-1 pt-1">
                  <input
                    value={values[field.key] ?? ''}
                    onChange={(e) =>
                      setValues((prev) => ({ ...prev, [field.key]: e.target.value }))
                    }
                    placeholder={field.placeholder}
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 placeholder:text-gray-400 outline-none focus:border-gray-400 focus:ring-1 focus:ring-gray-400 transition-colors font-mono"
                  />
                </div>
              </div>
            ))}
          </div>
        </div>
      ))}

      {tab.guardrails?.map((g) => {
        const tags = parseTagList(values[g.key] ?? '[]')
        return (
          <GuardrailTagInput
            key={g.key}
            label={g.label}
            desc={g.desc}
            configKey={g.key}
            tags={tags}
            onChange={(newTags) =>
              setValues((prev) => ({ ...prev, [g.key]: JSON.stringify(newTags) }))
            }
          />
        )
      })}

      <div className="flex items-center justify-end gap-3 pt-2">
        {saved && (
          <span className="flex items-center gap-1.5 text-sm text-emerald-600">
            <CheckCircle className="h-4 w-4" />
            Saved
          </span>
        )}
        <button
          onClick={handleSave}
          disabled={isPending}
          className="flex items-center gap-2 rounded-xl bg-gray-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
        >
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Settings
        </button>
      </div>
    </div>
  )
}

// ============================================
// PipelineFlowPanel
// ============================================

const PHASE_LABELS: Record<string, string> = {
  'pre-retrieval': 'Pre-Retrieval',
  'retrieval': 'Retrieval',
  'post-retrieval': 'Post-Retrieval',
  'generation': 'Generation',
  'evaluation': 'Evaluation',
}

const PHASE_COLORS: Record<string, string> = {
  'pre-retrieval': 'border-blue-200 bg-blue-50/50',
  'retrieval': 'border-emerald-200 bg-emerald-50/50',
  'post-retrieval': 'border-amber-200 bg-amber-50/50',
  'generation': 'border-purple-200 bg-purple-50/50',
  'evaluation': 'border-rose-200 bg-rose-50/50',
}

export interface PipelineFlowPanelProps {
  steps: PipelineStepInfo[] | null
  isLoading: boolean
  onSave: (updates: PipelineStepUpdate[]) => Promise<void>
}

export function PipelineFlowPanel({ steps, isLoading, onSave }: PipelineFlowPanelProps) {
  const [localSteps, setLocalSteps] = useState<PipelineStepInfo[]>([])
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [dragItem, setDragItem] = useState<string | null>(null)
  const [isPending, setIsPending] = useState(false)

  useEffect(() => {
    if (steps) setLocalSteps([...steps])
  }, [steps])

  const hasChanges = useMemo(() => {
    if (!steps || steps.length !== localSteps.length) return false
    return localSteps.some((local) => {
      const original = steps.find((s) => s.id === local.id)
      if (!original) return true
      return local.enabled !== original.enabled || local.order !== original.order
    })
  }, [steps, localSteps])

  const toggleStep = (stepId: string) => {
    setLocalSteps((prev) =>
      prev.map((s) => (s.id === stepId ? { ...s, enabled: !s.enabled } : s))
    )
  }

  const getMissingDeps = (stepId: string): string[] => {
    const step = localSteps.find((s) => s.id === stepId)
    if (!step || !step.enabled) return []
    const EXEC_PHASE_ORDER = ['pre-retrieval', 'retrieval', 'post-retrieval', 'generation', 'evaluation']
    const sorted = [...localSteps].sort((a, b) => {
      const pa = EXEC_PHASE_ORDER.indexOf(a.phase)
      const pb = EXEC_PHASE_ORDER.indexOf(b.phase)
      if (pa !== pb) return pa - pb
      return a.order - b.order
    })
    const providedBefore = new Set([
      'env', 'request', 'pipelineConfig', 'prompts', 'trace', 'tokenBreakdown',
      'queryService', 'startTime', 'cacheKey', 'recentHistory', 'isAnonymousNoHistory',
    ])
    for (const other of sorted) {
      if (other.id === stepId) break
      if (!other.enabled) continue
      for (const p of other.provides) providedBefore.add(p)
    }
    return step.requires.filter((r) => !providedBefore.has(r))
  }

  const handleDrop = (targetId: string) => {
    if (!dragItem || dragItem === targetId) { setDragItem(null); return }
    const dragStep = localSteps.find((s) => s.id === dragItem)
    const targetStep = localSteps.find((s) => s.id === targetId)
    if (!dragStep || !targetStep || dragStep.phase !== targetStep.phase) { setDragItem(null); return }

    setLocalSteps((prev) => {
      const phaseSteps = prev.filter((s) => s.phase === dragStep.phase)
      const otherSteps = prev.filter((s) => s.phase !== dragStep.phase)
      const dragIdx = phaseSteps.findIndex((s) => s.id === dragItem)
      const targetIdx = phaseSteps.findIndex((s) => s.id === targetId)
      const [moved] = phaseSteps.splice(dragIdx, 1)
      phaseSteps.splice(targetIdx, 0, moved)
      phaseSteps.forEach((s, i) => { s.order = i })
      return [...otherSteps, ...phaseSteps].sort((a, b) => {
        const phases = ['pre-retrieval', 'retrieval', 'post-retrieval', 'generation', 'evaluation']
        return phases.indexOf(a.phase) - phases.indexOf(b.phase) || a.order - b.order
      })
    })
    setDragItem(null)
  }

  const handleSave = async () => {
    const payload: PipelineStepUpdate[] = localSteps.map((s) => ({
      id: s.id,
      enabled: s.enabled,
      order: s.order,
    }))
    setError(null)
    setIsPending(true)
    try {
      await onSave(payload)
      setSaved(true)
      setTimeout(() => setSaved(false), 2500)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Save failed')
    } finally {
      setIsPending(false)
    }
  }

  const handleReset = () => {
    if (steps) setLocalSteps([...steps])
  }

  if (isLoading) {
    return (
      <div className="flex justify-center py-20">
        <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
      </div>
    )
  }

  const phases = ['pre-retrieval', 'retrieval', 'post-retrieval', 'generation', 'evaluation'] as const
  const grouped = phases.map((phase) => ({
    phase,
    steps: localSteps.filter((s) => s.phase === phase).sort((a, b) => a.order - b.order),
  }))

  return (
    <div className="space-y-6">
      {grouped.map(({ phase, steps: phaseSteps }) => (
        <div key={phase} className={`rounded-xl border ${PHASE_COLORS[phase]} overflow-hidden`}>
          <div className="border-b border-inherit px-5 py-3">
            <h2 className="text-sm font-semibold text-gray-900">{PHASE_LABELS[phase]}</h2>
            <p className="text-xs text-gray-400">{phaseSteps.length} steps</p>
          </div>
          <div className="divide-y divide-inherit">
            {phaseSteps.map((step) => {
              const missing = getMissingDeps(step.id)
              return (
                <div
                  key={step.id}
                  draggable
                  onDragStart={() => setDragItem(step.id)}
                  onDragOver={(e) => e.preventDefault()}
                  onDrop={() => handleDrop(step.id)}
                  className={`flex items-center gap-3 px-5 py-3 transition-colors ${dragItem === step.id ? 'opacity-50' : ''} ${step.enabled ? '' : 'opacity-60'}`}
                >
                  <GripVertical className="h-4 w-4 text-gray-300 cursor-grab shrink-0" />
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="text-sm font-medium text-gray-900">{step.name}</span>
                      <span className="font-mono text-[10px] text-gray-400">{step.id}</span>
                    </div>
                    <p className="text-xs text-gray-400 truncate">{step.description}</p>
                    {step.skipWhen.length > 0 && (
                      <p className="text-[10px] text-gray-300 mt-0.5">
                        skipWhen: {step.skipWhen.map((c) => `${c.field} ${c.operator} ${String(c.value)}`).join(', ')}
                      </p>
                    )}
                    {missing.length > 0 && (
                      <p className="text-[10px] text-red-500 mt-0.5 flex items-center gap-1">
                        <AlertTriangle className="h-3 w-3 inline shrink-0" />
                        Missing deps: {missing.join(', ')}
                      </p>
                    )}
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={step.enabled}
                      onChange={() => toggleStep(step.id)}
                      className="sr-only peer"
                    />
                    <div className="w-9 h-5 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-emerald-500"></div>
                  </label>
                </div>
              )
            })}
          </div>
        </div>
      ))}

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-600">
          {error}
        </div>
      )}

      <div className="flex items-center justify-end gap-3 pt-2">
        {saved && (
          <span className="flex items-center gap-1.5 text-sm text-emerald-600">
            <CheckCircle className="h-4 w-4" />
            Saved
          </span>
        )}
        <button
          onClick={handleReset}
          disabled={!hasChanges}
          className="flex items-center gap-2 rounded-xl border border-gray-200 px-4 py-2.5 text-sm font-medium text-gray-500 hover:bg-gray-50 disabled:opacity-40 transition-colors"
        >
          <RotateCcw className="h-4 w-4" />
          Reset
        </button>
        <button
          onClick={handleSave}
          disabled={isPending}
          className="flex items-center gap-2 rounded-xl bg-gray-900 px-5 py-2.5 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
        >
          {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save Settings
        </button>
      </div>
    </div>
  )
}

// ============================================
// PipelineConfigEditor — main component
// ============================================

export interface PipelineConfigEditorProps {
  /** Current full config key-value map */
  config: Record<string, string>
  /** Custom tabs (defaults to DEFAULT_CONFIG_TABS if not provided) */
  tabs?: TabConfig[]
  /** Save handler for config fields */
  onSaveConfig: (payload: Record<string, string>) => Promise<void>
  /** Pipeline steps (pass null while loading) */
  pipelineSteps?: PipelineStepInfo[] | null
  pipelineStepsLoading?: boolean
  onSavePipelineSteps?: (updates: PipelineStepUpdate[]) => Promise<void>
}

export function PipelineConfigEditor({
  config,
  tabs = DEFAULT_CONFIG_TABS,
  onSaveConfig,
  pipelineSteps,
  pipelineStepsLoading = false,
  onSavePipelineSteps,
}: PipelineConfigEditorProps) {
  const allTabIds = [...tabs.map((t) => t.id), 'pipeline']
  const [activeTab, setActiveTab] = useState(() => {
    if (typeof window !== 'undefined') {
      const hash = window.location.hash.slice(1)
      if (allTabIds.includes(hash)) return hash
    }
    return tabs[0]?.id ?? 'models'
  })

  useEffect(() => {
    const handleHashChange = () => {
      const hash = window.location.hash.slice(1)
      if (allTabIds.includes(hash)) setActiveTab(hash)
    }
    window.addEventListener('hashchange', handleHashChange)
    return () => window.removeEventListener('hashchange', handleHashChange)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleTabChange = useCallback((value: string) => {
    setActiveTab(value)
    window.history.replaceState(null, '', `#${value}`)
  }, [])

  const currentTab = tabs.find((t) => t.id === activeTab)

  return (
    <div className="max-w-2xl space-y-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900">AI Pipeline Settings</h1>
        <p className="mt-1 text-sm text-gray-500">
          All parameters take effect immediately after saving — each tab saves independently
        </p>
      </div>

      {/* Tab list */}
      <div className="flex flex-wrap gap-1 rounded-lg bg-gray-50 p-1 border border-gray-200">
        {tabs.map((tab) => (
          <button
            key={tab.id}
            onClick={() => handleTabChange(tab.id)}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === tab.id ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            {tab.label}
          </button>
        ))}
        {onSavePipelineSteps && (
          <button
            onClick={() => handleTabChange('pipeline')}
            className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              activeTab === 'pipeline' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            Pipeline Flow
          </button>
        )}
      </div>

      {/* Tab content */}
      {activeTab === 'pipeline' && onSavePipelineSteps ? (
        <PipelineFlowPanel
          steps={pipelineSteps ?? null}
          isLoading={pipelineStepsLoading}
          onSave={onSavePipelineSteps}
        />
      ) : currentTab ? (
        <TabPanel tab={currentTab} config={config} onSave={onSaveConfig} />
      ) : null}
    </div>
  )
}
