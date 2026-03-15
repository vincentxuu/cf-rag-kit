import { Hono } from 'hono';
import { z } from 'zod';
import type { Env } from '../types';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { EmbeddingService } from '../services/embedding';
import { STEP_REGISTRY, getDefaultStepConfigs } from '../services/pipeline/registry';
import { PipelineEngine } from '../services/pipeline/engine';
import type { PipelineStepConfig, BranchConfig } from '../services/pipeline/types';
import { getUserRankDetail, updateUserRank, recalculateAllRanks } from '../services/rank';
import {
  DEFAULT_PROMPT_INJECTION_KEYWORDS,
  DEFAULT_JAILBREAK_PATTERNS,
  DEFAULT_SYSTEM_PROMPT_LEAKAGE_PATTERNS,
} from '../utils/guardrails';
import {
  SYSTEM_PROMPT,
  TOOL_SELECTION_PROMPT,
  GENERAL_KNOWLEDGE_SYSTEM_PROMPT,
  HYDE_PROMPT,
  JUDGE_PROMPT,
  CONTEXTUAL_CHUNK_PROMPT,
  MULTI_QUERY_EXPANSION_PROMPT,
  AGENTIC_DECISION_PROMPT,
  QUERY_TEMPLATE,
} from '../utils/ai-prompts';

const adminAiRoutes = new Hono<{ Bindings: Env }>();

// All routes require admin authentication
adminAiRoutes.use('*', authMiddleware, adminMiddleware);

// =============================================
// GET /dashboard - KPI metrics
// =============================================

adminAiRoutes.get('/dashboard', async (c) => {
  try {
    const [totalRow, todayRow, latencyRow, feedbackRow, tokenRow] = await Promise.all([
      c.env.DB.prepare(`SELECT COUNT(*) as count FROM ai_query_logs`).first<{ count: number }>(),
      c.env.DB.prepare(
        `SELECT COUNT(*) as count FROM ai_query_logs WHERE created_at >= datetime('now', '-1 day')`
      ).first<{ count: number }>(),
      c.env.DB.prepare(
        `SELECT AVG(latency_ms) as avg_latency FROM ai_query_logs
         WHERE created_at >= datetime('now', '-7 days') AND latency_ms IS NOT NULL`
      ).first<{ avg_latency: number | null }>(),
      c.env.DB.prepare(
        `SELECT COUNT(CASE WHEN feedback_score >= 4 THEN 1 END) as positive,
                COUNT(feedback_score) as total
         FROM ai_query_logs`
      ).first<{ positive: number; total: number }>(),
      c.env.DB.prepare(
        `SELECT SUM(token_count) as total_tokens,
                SUM(CASE WHEN created_at >= datetime('now', '-1 day') THEN token_count ELSE 0 END) as tokens_today
         FROM ai_query_logs WHERE token_count IS NOT NULL`
      ).first<{ total_tokens: number | null; tokens_today: number | null }>(),
    ]);

    const [weeklyRows, topQueriesRows, weeklyTokenRows] = await Promise.all([
      c.env.DB.prepare(
        `SELECT date(created_at) as day, COUNT(*) as count
         FROM ai_query_logs
         WHERE created_at >= datetime('now', '-7 days')
         GROUP BY date(created_at) ORDER BY day ASC`
      ).all<{ day: string; count: number }>(),
      c.env.DB.prepare(
        `SELECT query, COUNT(*) as count
         FROM ai_query_logs
         WHERE created_at >= datetime('now', '-7 days')
         GROUP BY query ORDER BY count DESC LIMIT 10`
      ).all<{ query: string; count: number }>(),
      c.env.DB.prepare(
        `SELECT date(created_at) as day, SUM(token_count) as tokens
         FROM ai_query_logs
         WHERE created_at >= datetime('now', '-7 days') AND token_count IS NOT NULL
         GROUP BY date(created_at) ORDER BY day ASC`
      ).all<{ day: string; tokens: number }>(),
    ]);

    let healthStatus = 'unknown';
    try {
      const embeddingService = new EmbeddingService(c.env);
      await embeddingService.embed('health check');
      healthStatus = 'healthy';
    } catch {
      healthStatus = 'unhealthy';
    }

    const successRate =
      feedbackRow && feedbackRow.total > 0 ? feedbackRow.positive / feedbackRow.total : null;

    return c.json({
      success: true,
      data: {
        total_queries: totalRow?.count ?? 0,
        queries_today: todayRow?.count ?? 0,
        avg_latency_ms: latencyRow?.avg_latency ? Math.round(latencyRow.avg_latency) : null,
        success_rate: successRate,
        total_tokens: tokenRow?.total_tokens ?? 0,
        tokens_today: tokenRow?.tokens_today ?? 0,
        queries_weekly: weeklyRows.results,
        tokens_weekly: weeklyTokenRows.results,
        top_queries: topQueriesRows.results,
        health: { status: healthStatus },
      },
    });
  } catch (error) {
    console.error('Admin AI dashboard error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load KPI data' }, 500);
  }
});

// =============================================
// GET /stats - Token usage aggregation (for cost estimation)
// =============================================

adminAiRoutes.get('/stats', async (c) => {
  const from = c.req.query('from');
  const to = c.req.query('to');

  const conditions: string[] = [];
  const bindings: string[] = [];

  if (from) { conditions.push('created_at >= ?'); bindings.push(from); }
  if (to)   { conditions.push('created_at <= ?'); bindings.push(to + 'T23:59:59'); }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const [summary, byType] = await Promise.all([
      c.env.DB.prepare(
        `SELECT
           COUNT(*) as total_queries,
           COALESCE(SUM(token_count), 0) as total_tokens,
           SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) as cache_hits,
           CAST(COALESCE(AVG(CASE WHEN token_count IS NOT NULL THEN token_count END), 0) AS INTEGER) as avg_tokens,
           COALESCE(SUM(
             CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.main_generation.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.tool_selection.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.text_to_sql.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.hyde.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.multi_query.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.self_reflection_regen.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.judge.prompt_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.judge_2nd.prompt_tokens'), 0) AS INTEGER)
           ), 0) as total_prompt_tokens,
           COALESCE(SUM(
             CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.main_generation.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.tool_selection.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.text_to_sql.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.hyde.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.multi_query.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.self_reflection_regen.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.judge.completion_tokens'), 0) AS INTEGER)
             + CAST(COALESCE(json_extract(pipeline_trace, '$.token_breakdown.judge_2nd.completion_tokens'), 0) AS INTEGER)
           ), 0) as total_completion_tokens,
           COUNT(CASE WHEN pipeline_trace IS NOT NULL THEN 1 END) as trace_count
         FROM ai_query_logs ${where}`
      ).bind(...bindings).first<{
        total_queries: number;
        total_tokens: number;
        cache_hits: number;
        avg_tokens: number;
        total_prompt_tokens: number;
        total_completion_tokens: number;
        trace_count: number;
      }>(),
      c.env.DB.prepare(
        `SELECT query_type, COUNT(*) as count FROM ai_query_logs ${where} GROUP BY query_type`
      ).bind(...bindings).all<{ query_type: string | null; count: number }>(),
    ]);

    const byTypeMap: Record<string, number> = {};
    for (const row of byType.results) {
      byTypeMap[row.query_type ?? 'unknown'] = row.count;
    }

    return c.json({
      success: true,
      data: {
        total_queries: summary?.total_queries ?? 0,
        total_tokens: summary?.total_tokens ?? 0,
        cache_hits: summary?.cache_hits ?? 0,
        avg_tokens: summary?.avg_tokens ?? 0,
        total_prompt_tokens: summary?.total_prompt_tokens ?? 0,
        total_completion_tokens: summary?.total_completion_tokens ?? 0,
        trace_count: summary?.trace_count ?? 0,
        by_type: {
          simple: byTypeMap['simple'] ?? 0,
          complex: byTypeMap['complex'] ?? 0,
          general: byTypeMap['general-knowledge'] ?? 0,
          blocked: byTypeMap['guardrails_blocked'] ?? 0,
        },
      },
    });
  } catch (error) {
    console.error('Admin AI stats error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load statistics' }, 500);
  }
});

// =============================================
// GET /logs - Paginated query log list with filters
// =============================================

adminAiRoutes.get('/logs', async (c) => {
  const page = Math.max(1, parseInt(c.req.query('page') ?? '1', 10));
  const limit = Math.min(100, parseInt(c.req.query('limit') ?? '20', 10));
  const offset = (page - 1) * limit;
  const from = c.req.query('from');
  const to = c.req.query('to');
  const feedback_min = c.req.query('feedback_min');
  const feedback_max = c.req.query('feedback_max');
  const query_type = c.req.query('query_type');
  const search = c.req.query('search');
  const user_id = c.req.query('user_id');

  const conditions: string[] = [];
  const bindings: (string | number)[] = [];

  if (from)          { conditions.push('l.created_at >= ?');      bindings.push(from); }
  if (to)            { conditions.push('l.created_at <= ?');      bindings.push(to + 'T23:59:59'); }
  if (feedback_min)  { conditions.push('l.feedback_score >= ?');  bindings.push(parseInt(feedback_min, 10)); }
  if (feedback_max)  { conditions.push('l.feedback_score <= ?');  bindings.push(parseInt(feedback_max, 10)); }
  if (query_type)    { conditions.push('l.query_type = ?');       bindings.push(query_type); }
  if (search)        { conditions.push('l.query LIKE ?');         bindings.push(`%${search}%`); }
  if (user_id)       { conditions.push('l.user_id = ?');          bindings.push(user_id); }

  const where = conditions.length > 0 ? `WHERE ${conditions.join(' AND ')}` : '';

  try {
    const countRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as count FROM ai_query_logs l ${where}`
    ).bind(...bindings).first<{ count: number }>();

    const rows = await c.env.DB.prepare(
      `SELECT l.id, l.query, l.latency_ms, l.feedback_score, l.created_at,
              l.user_id, u.username, u.display_name,
              l.query_type, l.model_used, l.retrieval_score, l.self_reflection_triggered,
              l.groundedness_score, l.auto_score,
              l.embedding_ms, l.retrieval_ms, l.generation_ms,
              l.token_count, l.is_high_consumption,
              l.cache_hit, l.hyde_triggered
       FROM ai_query_logs l
       LEFT JOIN users u ON l.user_id = u.id
       ${where}
       ORDER BY l.created_at DESC
       LIMIT ? OFFSET ?`
    ).bind(...bindings, limit, offset).all();

    return c.json({
      success: true,
      data: { logs: rows.results, total: countRow?.count ?? 0, page, limit },
    });
  } catch (error) {
    console.error('Admin AI logs error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load logs' }, 500);
  }
});

// =============================================
// GET /logs/:id - Full pipeline trace detail for a single log
// =============================================

adminAiRoutes.get('/logs/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const [log, flagRows] = await Promise.all([
      c.env.DB.prepare(
        `SELECT l.*, u.username, u.display_name
         FROM ai_query_logs l
         LEFT JOIN users u ON l.user_id = u.id
         WHERE l.id = ?`
      ).bind(id).first<Record<string, unknown>>(),
      c.env.DB.prepare(
        `SELECT flag_reason, is_reviewed, created_at FROM ai_flagged_responses WHERE query_log_id = ?`
      ).bind(id).all<{ flag_reason: string; is_reviewed: number; created_at: string }>(),
    ]);

    if (!log) {
      return c.json({ success: false, error: 'NotFound', message: 'Log not found' }, 404);
    }

    let sources: unknown[] = [];
    try { sources = JSON.parse((log.sources as string) ?? '[]'); } catch { /* ignore */ }

    let pipelineTrace: unknown = null;
    try { pipelineTrace = JSON.parse((log.pipeline_trace as string) ?? 'null'); } catch { /* ignore */ }

    const isCacheHit = Boolean(log.cache_hit);
    const pt = pipelineTrace as Record<string, unknown> | null;
    const pipeline = {
      guardrails_input: {
        service: 'utils/guardrails.ts',
        description: 'Input guardrails: detect prompt injection, jailbreak attempts, and blocked terms',
        skipped: isCacheHit,
        ...((pt?.guardrails_input as Record<string, unknown> | undefined) ?? {}),
      },
      cache: {
        service: 'Cloudflare KV',
        description: 'Query cache (TTL 1 hour, keyed with personalization hash)',
        hit: isCacheHit,
      },
      quota_check: {
        service: 'services/rank.ts',
        description: 'User tier quota validation and atomic deduction',
        skipped: isCacheHit,
        ...((pt?.quota_check as Record<string, unknown> | undefined) ?? {}),
      },
      query_parsing: {
        service: 'services/query.ts#parseQueryWithLLM',
        description: 'LLM A: Tool calling to parse query intent (document search / general knowledge)',
        query_type: (log.query_type as string) ?? null,
        skipped: isCacheHit,
      },
      text_to_sql: {
        service: 'services/pipeline/steps/text-to-sql.ts',
        description: 'Text-to-SQL: retrieve candidate rows for SQL / hybrid / clarification queries',
        path: (pt?.text_to_sql as Record<string, unknown> | undefined)?.path as string ?? null,
        candidate_count:
          typeof (pt?.text_to_sql as Record<string, unknown> | undefined)?.candidate_count === 'number'
            ? (pt?.text_to_sql as Record<string, unknown> | undefined)?.candidate_count
            : null,
        skipped:
          isCacheHit ||
          !['sql', 'hybrid', 'clarification-needed'].includes((log.query_type as string) ?? ''),
        ...((pt?.text_to_sql as Record<string, unknown> | undefined) ?? {}),
      },
      hyde: {
        service: 'services/query.ts#generateHyDE',
        description: 'LLM B: HyDE generates a hypothetical document to improve semantic retrieval (complex queries only)',
        triggered: Boolean(log.hyde_triggered),
        skipped: isCacheHit || log.query_type === 'general-knowledge',
      },
      filter: {
        service: 'services/query.ts',
        description: 'Build Vectorize metadata filter from query parameters',
        skipped: isCacheHit || log.query_type === 'general-knowledge',
        ...((pt?.filter as Record<string, unknown> | undefined) ?? {}),
      },
      embedding: {
        service: 'services/embedding.ts (Workers AI bge-m3)',
        description: 'Encode query (and hydeDoc) into vectors',
        duration_ms: (log.embedding_ms as number) ?? null,
        skipped: isCacheHit || log.query_type === 'general-knowledge',
      },
      retrieval: {
        service: 'Vectorize + D1',
        description: 'Dual-path vector search → RRF merge → cross-encoder reranking → MMR → popularity weighting',
        duration_ms: (log.retrieval_ms as number) ?? null,
        top_score: (log.retrieval_score as number) ?? null,
        doc_count: sources.length,
        skipped: isCacheHit || log.query_type === 'general-knowledge',
      },
      generation: {
        service: 'Workers AI (LLM C)',
        description: 'Main answer generation with conversation history and personalized system prompt',
        model: (log.model_used as string) ?? null,
        duration_ms: (log.generation_ms as number) ?? null,
        token_count: (log.token_count as number) ?? null,
        is_high_consumption: Boolean(log.is_high_consumption),
        skipped: isCacheHit,
      },
      self_reflection: {
        service: 'Workers AI (LLM C)',
        description: 'Self-reflection: regenerate answer if quality threshold not met (complex queries only, max 1 retry)',
        triggered: Boolean(log.self_reflection_triggered),
        skipped: isCacheHit || log.query_type !== 'complex',
      },
      judge: {
        service: 'services/query.ts#runJudge',
        description: 'LLM Judge: evaluate groundedness (0–1) and quality score (1–4)',
        groundedness_score: (log.groundedness_score as number) ?? null,
        auto_score: (log.auto_score as number) ?? null,
        skipped: isCacheHit || log.query_type === 'general-knowledge',
        ...((pt?.judge_detail as Record<string, unknown> | undefined) ?? {}),
      },
      guardrails_output: {
        service: 'utils/guardrails.ts',
        description: 'Output guardrails: filter system prompt leakage and PII, truncate oversized responses',
        skipped: isCacheHit,
        ...((pt?.guardrails_output as Record<string, unknown> | undefined) ?? {}),
      },
      memory_extraction: {
        service: 'services/memory-extractor.ts',
        description: 'Async memory extraction for authenticated users (waitUntil)',
        skipped: isCacheHit || !log.user_id,
        ...((pt?.memory_extraction as Record<string, unknown> | undefined) ?? {}),
      },
    };

    const flags = flagRows.results ?? [];

    return c.json({
      success: true,
      data: {
        id: log.id,
        query: log.query,
        response: log.response,
        created_at: log.created_at,
        user: log.user_id
          ? { id: log.user_id, username: log.username, display_name: log.display_name }
          : null,
        pipeline,
        pipeline_trace: pipelineTrace,
        quality: {
          groundedness_score: (log.groundedness_score as number) ?? null,
          auto_score: (log.auto_score as number) ?? null,
          feedback_score: (log.feedback_score as number) ?? null,
          feedback_text: (log.feedback_text as string) ?? null,
          flags: flags.map((f) => ({
            type: f.flag_reason,
            is_reviewed: Boolean(f.is_reviewed),
            created_at: f.created_at,
          })),
        },
        latency: {
          total_ms: (log.latency_ms as number) ?? null,
          embedding_ms: (log.embedding_ms as number) ?? null,
          retrieval_ms: (log.retrieval_ms as number) ?? null,
          generation_ms: (log.generation_ms as number) ?? null,
        },
        sources,
      },
    });
  } catch (error) {
    console.error('Admin AI log detail error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load log' }, 500);
  }
});

// =============================================
// GET /knowledge - Knowledge base index status
// =============================================

adminAiRoutes.get('/knowledge', async (c) => {
  try {
    const indexedRows = await c.env.DB.prepare(
      `SELECT type, COUNT(*) as count, MAX(created_at) as last_indexed_at
       FROM ai_documents GROUP BY type`
    ).all<{ type: string; count: number; last_indexed_at: string | null }>();

    const indexedMap = new Map(indexedRows.results.map((r) => [r.type, r]));
    const allTypes = new Set(indexedMap.keys());

    const sources = Array.from(allTypes).map((type) => ({
      type,
      label: type,
      total: indexedMap.get(type)?.count ?? 0,
      indexed: indexedMap.get(type)?.count ?? 0,
      last_indexed_at: indexedMap.get(type)?.last_indexed_at ?? null,
    }));

    return c.json({ success: true, data: { sources } });
  } catch (error) {
    console.error('Admin AI knowledge error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load knowledge base status' }, 500);
  }
});

// =============================================
// GET /prompts/defaults - Default prompt templates
// =============================================

const PROMPT_DEFAULTS = [
  { name: 'system_prompt',                  label: 'System Prompt',             content: SYSTEM_PROMPT,                   variables: [] as string[] },
  { name: 'tool_selection_prompt',           label: 'Tool Calling Query Parser', content: TOOL_SELECTION_PROMPT,           variables: ['query', 'collections', 'categories', 'tags'] },
  { name: 'general_knowledge_system_prompt', label: 'General Knowledge Prompt',  content: GENERAL_KNOWLEDGE_SYSTEM_PROMPT, variables: [] as string[] },
  { name: 'hyde_prompt',                     label: 'HyDE Document Generator',   content: HYDE_PROMPT,                     variables: ['query'] },
  { name: 'judge_prompt',                    label: 'Judge Quality Evaluator',   content: JUDGE_PROMPT,                    variables: ['context', 'query', 'response'] },
  { name: 'contextual_chunk_prompt',         label: 'Contextual RAG Summarizer', content: CONTEXTUAL_CHUNK_PROMPT,         variables: ['type', 'content'] },
  { name: 'multi_query_expansion_prompt',    label: 'Multi-Query Expander',      content: MULTI_QUERY_EXPANSION_PROMPT,    variables: ['query', 'count'] },
  { name: 'agentic_decision_prompt',         label: 'Agentic Decision',          content: AGENTIC_DECISION_PROMPT,         variables: ['query', 'count', 'evidence_summary', 'min_docs', 'remaining_steps'] },
  { name: 'query_template',                  label: 'Query Template',            content: QUERY_TEMPLATE,                  variables: ['context', 'query'] },
];

adminAiRoutes.get('/prompts/defaults', async (c) => {
  return c.json({ success: true, data: PROMPT_DEFAULTS });
});

// =============================================
// GET /prompts - Prompt list
// =============================================

adminAiRoutes.get('/prompts', async (c) => {
  const name = c.req.query('name');
  try {
    const rows = name
      ? await c.env.DB.prepare(
          `SELECT id, name, version, content, variables, status, created_at, updated_at
           FROM ai_prompts WHERE name = ? ORDER BY version DESC`
        ).bind(name).all()
      : await c.env.DB.prepare(
          `SELECT id, name, version, status, created_at, updated_at
           FROM ai_prompts ORDER BY name, version DESC`
        ).all();
    return c.json({ success: true, data: rows.results });
  } catch (error) {
    console.error('Admin AI prompts error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load prompts' }, 500);
  }
});

// =============================================
// POST /prompts - Create a prompt
// =============================================

const createPromptSchema = z.object({
  name: z.string().min(1),
  content: z.string().min(1),
  variables: z.array(z.string()).optional().default([]),
  status: z.enum(['draft', 'active', 'archived']).optional().default('draft'),
});

adminAiRoutes.post('/prompts', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = createPromptSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const { name, content, variables, status } = parseResult.data;

  try {
    const latest = await c.env.DB.prepare(
      `SELECT MAX(version) as max_version FROM ai_prompts WHERE name = ?`
    ).bind(name).first<{ max_version: number | null }>();
    const version = (latest?.max_version ?? 0) + 1;

    const effectiveStatus = status ?? 'active';
    if (effectiveStatus === 'active') {
      await c.env.DB.prepare(
        `UPDATE ai_prompts SET status = 'archived', updated_at = CURRENT_TIMESTAMP WHERE name = ? AND status = 'active'`
      ).bind(name).run();
    }

    const id = crypto.randomUUID();
    await c.env.DB.prepare(
      `INSERT INTO ai_prompts (id, name, version, content, variables, status) VALUES (?, ?, ?, ?, ?, ?)`
    ).bind(id, name, version, content, JSON.stringify(variables), effectiveStatus).run();

    return c.json({ success: true, data: { id, name, version, status: effectiveStatus } }, 201);
  } catch (error) {
    console.error('Admin AI create prompt error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to create prompt' }, 500);
  }
});

// =============================================
// GET /prompts/:id - Get single prompt
// =============================================

adminAiRoutes.get('/prompts/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const prompt = await c.env.DB.prepare(`SELECT * FROM ai_prompts WHERE id = ?`).bind(id).first();
    if (!prompt) return c.json({ success: false, error: 'NotFound', message: 'Prompt not found' }, 404);
    return c.json({ success: true, data: prompt });
  } catch (error) {
    console.error('Admin AI get prompt error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load prompt' }, 500);
  }
});

// =============================================
// PUT /prompts/:id - Update a prompt
// =============================================

const updatePromptSchema = z.object({
  content: z.string().min(1).optional(),
  variables: z.array(z.string()).optional(),
  status: z.enum(['draft', 'active', 'archived']).optional(),
});

adminAiRoutes.put('/prompts/:id', async (c) => {
  const id = c.req.param('id');
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = updatePromptSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const updates = parseResult.data;

  try {
    const fields: string[] = [];
    const vals: unknown[] = [];
    if (updates.content !== undefined)   { fields.push('content = ?');   vals.push(updates.content); }
    if (updates.variables !== undefined) { fields.push('variables = ?'); vals.push(JSON.stringify(updates.variables)); }
    if (updates.status !== undefined)    { fields.push('status = ?');    vals.push(updates.status); }

    if (fields.length === 0) {
      return c.json({ success: false, error: 'ValidationError', message: 'No fields provided for update' }, 400);
    }

    fields.push('updated_at = CURRENT_TIMESTAMP');
    const result = await c.env.DB.prepare(
      `UPDATE ai_prompts SET ${fields.join(', ')} WHERE id = ?`
    ).bind(...vals, id).run();

    if (result.meta.changes === 0) {
      return c.json({ success: false, error: 'NotFound', message: 'Prompt not found' }, 404);
    }
    return c.json({ success: true, message: 'Prompt updated' });
  } catch (error) {
    console.error('Admin AI update prompt error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to update prompt' }, 500);
  }
});

// =============================================
// DELETE /prompts/:id - Delete a prompt
// =============================================

adminAiRoutes.delete('/prompts/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const result = await c.env.DB.prepare(`DELETE FROM ai_prompts WHERE id = ?`).bind(id).run();
    if (result.meta.changes === 0) {
      return c.json({ success: false, error: 'NotFound', message: 'Prompt not found' }, 404);
    }
    return c.json({ success: true, message: 'Prompt deleted' });
  } catch (error) {
    console.error('Admin AI delete prompt error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to delete prompt' }, 500);
  }
});

// =============================================
// GET /config - Get AI configuration
// =============================================

adminAiRoutes.get('/config', async (c) => {
  try {
    const rows = await c.env.DB.prepare(
      `SELECT key, value FROM ai_config ORDER BY key`
    ).all<{ key: string; value: string }>();

    const config: Record<string, string> = {
      prompt_injection_keywords: JSON.stringify(DEFAULT_PROMPT_INJECTION_KEYWORDS),
      jailbreak_patterns: JSON.stringify(DEFAULT_JAILBREAK_PATTERNS),
      system_prompt_leakage_patterns: JSON.stringify(DEFAULT_SYSTEM_PROMPT_LEAKAGE_PATTERNS),
    };
    for (const row of rows.results) {
      config[row.key] = row.value;
    }
    return c.json({ success: true, data: config });
  } catch (error) {
    console.error('Admin AI get config error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load configuration' }, 500);
  }
});

// =============================================
// PUT /config - Update AI configuration (key-value merge)
// =============================================

adminAiRoutes.put('/config', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = z.record(z.string(), z.string()).safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const updates = parseResult.data;

  try {
    const stmts = Object.entries(updates).map(([key, value]) =>
      c.env.DB.prepare(
        `INSERT INTO ai_config (key, value) VALUES (?, ?)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = CURRENT_TIMESTAMP`
      ).bind(key, value)
    );
    if (stmts.length > 0) await c.env.DB.batch(stmts);
    return c.json({ success: true, message: 'Configuration updated' });
  } catch (error) {
    console.error('Admin AI update config error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to update configuration' }, 500);
  }
});

// =============================================
// GET /users/:userId/rank - Get user rank detail
// =============================================

adminAiRoutes.get('/users/:userId/rank', async (c) => {
  const userId = c.req.param('userId');
  try {
    const detail = await getUserRankDetail(userId, c.env.DB);
    if (!detail) return c.json({ success: false, error: 'NotFound', message: 'No rank record for this user' }, 404);
    return c.json({ success: true, data: detail });
  } catch (error) {
    console.error('Admin get user rank error:', error);
    return c.json({ success: false, error: 'DatabaseError' }, 500);
  }
});

// =============================================
// PUT /users/:userId/rank-override - Manually override user tier
// =============================================

const rankOverrideSchema = z.object({
  rank: z.enum(['free', 'starter', 'pro', 'enterprise']).nullable(),
});

const RANK_LIMITS: Record<string, { daily_ai_limit: number; daily_token_limit: number }> = {
  free:       { daily_ai_limit: 2,  daily_token_limit: 5000  },
  starter:    { daily_ai_limit: 6,  daily_token_limit: 15000 },
  pro:        { daily_ai_limit: 12, daily_token_limit: 30000 },
  enterprise: { daily_ai_limit: 24, daily_token_limit: 60000 },
};

adminAiRoutes.put('/users/:userId/rank-override', async (c) => {
  const userId = c.req.param('userId');
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = rankOverrideSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const { rank } = parseResult.data;

  try {
    if (rank === null) {
      await c.env.DB.prepare(
        `UPDATE user_ranks SET rank_override_id = NULL, updated_at = datetime('now') WHERE user_id = ?`
      ).bind(userId).run();
      await updateUserRank(userId, c.env.DB);
    } else {
      const limits = RANK_LIMITS[rank];
      await c.env.DB.prepare(
        `UPDATE user_ranks SET rank_override_id = ?, rank_id = ?, daily_ai_limit = ?, daily_token_limit = ?, updated_at = datetime('now') WHERE user_id = ?`
      ).bind(rank, rank, limits.daily_ai_limit, limits.daily_token_limit, userId).run();
    }
    return c.json({
      success: true,
      message: rank ? `Tier overridden to "${rank}"` : 'Override cleared — automatic calculation restored',
    });
  } catch (error) {
    console.error('Admin rank override error:', error);
    return c.json({ success: false, error: 'DatabaseError' }, 500);
  }
});

// =============================================
// POST /recalculate-ranks - Manually trigger rank recalculation
// =============================================

adminAiRoutes.post('/recalculate-ranks', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = z.object({ user_id: z.string().min(1) }).safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const { user_id } = parseResult.data;

  try {
    if (user_id === 'all') {
      c.executionCtx.waitUntil(recalculateAllRanks(c.env.DB));
      return c.json({ success: true, message: 'Rank recalculation scheduled for all users' });
    }
    const updated = await updateUserRank(user_id, c.env.DB);
    return c.json({ success: true, data: updated });
  } catch (error) {
    console.error('Admin recalculate ranks error:', error);
    return c.json({ success: false, error: 'DatabaseError' }, 500);
  }
});

// =============================================
// GET /quality-stats - Quality KPI stats (past 7 days)
// =============================================

adminAiRoutes.get('/quality-stats', async (c) => {
  try {
    const [dailyRows, overallRow] = await Promise.all([
      c.env.DB.prepare(
        `SELECT date(created_at) as date,
                AVG(groundedness_score) as avg_groundedness,
                AVG(auto_score) as avg_auto_score,
                AVG(feedback_score) as avg_feedback
         FROM ai_query_logs
         WHERE created_at >= datetime('now', '-7 days')
         GROUP BY date(created_at) ORDER BY date ASC`
      ).all<{ date: string; avg_groundedness: number | null; avg_auto_score: number | null; avg_feedback: number | null }>(),
      c.env.DB.prepare(
        `SELECT AVG(groundedness_score) as avg_groundedness,
                AVG(auto_score) as avg_auto_score,
                AVG(feedback_score) as avg_feedback
         FROM ai_query_logs
         WHERE created_at >= datetime('now', '-7 days')`
      ).first<{ avg_groundedness: number | null; avg_auto_score: number | null; avg_feedback: number | null }>(),
    ]);

    return c.json({
      success: true,
      data: {
        daily: dailyRows.results,
        overall: overallRow ?? { avg_groundedness: null, avg_auto_score: null, avg_feedback: null },
      },
    });
  } catch (error) {
    console.error('Admin quality-stats error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load quality statistics' }, 500);
  }
});

// =============================================
// GET /latency-stats - RAG per-phase latency analysis (past 24 hours)
// =============================================

adminAiRoutes.get('/latency-stats', async (c) => {
  try {
    const countRow = await c.env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM ai_query_logs
       WHERE created_at >= datetime('now', '-1 day') AND embedding_ms IS NOT NULL`
    ).first<{ cnt: number }>();

    const sampleCount = countRow?.cnt ?? 0;

    const getPercentile = async (col: string, pct: number): Promise<number | null> => {
      if (sampleCount === 0) return null;
      const offsetVal = Math.max(0, Math.floor(sampleCount * pct) - 1);
      const row = await c.env.DB.prepare(
        `SELECT ${col} as val FROM ai_query_logs
         WHERE created_at >= datetime('now', '-1 day') AND ${col} IS NOT NULL
         ORDER BY ${col} ASC LIMIT 1 OFFSET ?`
      ).bind(offsetVal).first<{ val: number | null }>();
      return row?.val ?? null;
    };

    const [
      embeddingP50, embeddingP95,
      retrievalP50, retrievalP95,
      generationP50, generationP95,
    ] = await Promise.all([
      getPercentile('embedding_ms', 0.5),
      getPercentile('embedding_ms', 0.95),
      getPercentile('retrieval_ms', 0.5),
      getPercentile('retrieval_ms', 0.95),
      getPercentile('generation_ms', 0.5),
      getPercentile('generation_ms', 0.95),
    ]);

    return c.json({
      success: true,
      data: {
        embedding_p50: embeddingP50,
        embedding_p95: embeddingP95,
        retrieval_p50: retrievalP50,
        retrieval_p95: retrievalP95,
        generation_p50: generationP50,
        generation_p95: generationP95,
        sample_count: sampleCount,
      },
    });
  } catch (error) {
    console.error('Admin latency-stats error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load latency statistics' }, 500);
  }
});

// =============================================
// GET /flagged - Pending review list
// =============================================

adminAiRoutes.get('/flagged', async (c) => {
  const reason = c.req.query('reason') as string | undefined;

  const validReasons = ['low_groundedness', 'low_feedback', 'score_discrepancy'];
  if (reason && !validReasons.includes(reason)) {
    return c.json({ success: false, error: 'ValidationError', message: 'Invalid reason filter' }, 400);
  }

  try {
    const whereClause = reason
      ? `WHERE f.is_reviewed = 0 AND f.flag_reason = ?`
      : `WHERE f.is_reviewed = 0`;

    const stmt = reason
      ? c.env.DB.prepare(
          `SELECT f.id, f.query_log_id, f.flag_reason, f.created_at,
                  l.query, l.groundedness_score, l.auto_score, l.feedback_score
           FROM ai_flagged_responses f
           JOIN ai_query_logs l ON f.query_log_id = l.id
           ${whereClause}
           ORDER BY f.created_at DESC LIMIT 50`
        ).bind(reason)
      : c.env.DB.prepare(
          `SELECT f.id, f.query_log_id, f.flag_reason, f.created_at,
                  l.query, l.groundedness_score, l.auto_score, l.feedback_score
           FROM ai_flagged_responses f
           JOIN ai_query_logs l ON f.query_log_id = l.id
           ${whereClause}
           ORDER BY f.created_at DESC LIMIT 50`
        );

    const rows = await stmt.all<{
      id: string;
      query_log_id: string;
      flag_reason: string;
      created_at: string;
      query: string;
      groundedness_score: number | null;
      auto_score: number | null;
      feedback_score: number | null;
    }>();

    return c.json({ success: true, data: rows.results, total: rows.results.length });
  } catch (error) {
    console.error('Admin flagged list error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load flagged responses' }, 500);
  }
});

// =============================================
// PATCH /flagged/:id - Mark as reviewed
// =============================================

adminAiRoutes.patch('/flagged/:id', async (c) => {
  const id = c.req.param('id');
  try {
    const result = await c.env.DB.prepare(
      `UPDATE ai_flagged_responses SET is_reviewed = 1 WHERE id = ?`
    ).bind(id).run();

    if (result.meta.changes === 0) {
      return c.json({ success: false, error: 'NotFound', message: 'Flag record not found' }, 404);
    }

    return c.json({ success: true, message: 'Marked as reviewed' });
  } catch (error) {
    console.error('Admin flagged patch error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to update flag' }, 500);
  }
});

// =============================================
// GET /pipeline-steps - Query pipeline step configuration
// =============================================

adminAiRoutes.get('/pipeline-steps', async (c) => {
  try {
    const row = await c.env.DB.prepare(
      `SELECT value FROM ai_config WHERE key = 'pipeline_steps'`
    ).first<{ value: string }>();

    const savedConfigs: PipelineStepConfig[] = row ? JSON.parse(row.value) : [];
    const savedMap = new Map(savedConfigs.map((s) => [s.id, s]));

    // STEP_REGISTRY is Record<StepId, PipelineStepMeta> — iterate with Object.values
    const steps = (Object.values(STEP_REGISTRY) as Array<{
      id: string;
      name: string;
      description: string;
      phase: string;
      defaultEnabled: boolean;
      defaultOrder: number;
      requires: string[];
      provides: string[];
      skipWhen?: string[];
    }>).map((meta) => {
      const saved = savedMap.get(meta.id as PipelineStepConfig['id']);
      return {
        id: meta.id,
        name: meta.name,
        description: meta.description,
        phase: meta.phase,
        enabled: saved?.enabled ?? meta.defaultEnabled,
        order: saved?.order ?? meta.defaultOrder,
        requires: meta.requires,
        provides: meta.provides,
        skipWhen: meta.skipWhen ?? [],
      };
    });

    return c.json({ success: true, data: steps });
  } catch (error) {
    console.error('Admin pipeline-steps GET error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load pipeline configuration' }, 500);
  }
});

// =============================================
// PUT /pipeline-steps - Update pipeline step configuration
// =============================================

const pipelineStepSchema = z.object({
  id: z.string(),
  enabled: z.boolean(),
  order: z.number().int().min(0).max(100),
});

adminAiRoutes.put('/pipeline-steps', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = z.object({ steps: z.array(pipelineStepSchema) }).safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }

  try {
    const { steps } = parseResult.data;

    const validIds = new Set<string>(Object.keys(STEP_REGISTRY));
    const invalidIds = steps.filter((s) => !validIds.has(s.id));
    if (invalidIds.length > 0) {
      return c.json(
        {
          success: false,
          error: 'ValidationError',
          message: `Invalid step IDs: ${invalidIds.map((s) => s.id).join(', ')}`,
        },
        400
      );
    }

    const validation = PipelineEngine.validateDependencies(steps as PipelineStepConfig[]);
    if (!validation.valid) {
      return c.json(
        {
          success: false,
          error: 'DependencyConflict',
          message: 'Dependency conflict detected',
          conflicts: validation.errors,
        },
        400
      );
    }

    const adminId = c.get('userId') as string | undefined;
    const changed = steps.map((s) => `${s.id}:${s.enabled ? 'on' : 'off'}:${s.order}`).join(', ');
    console.info(`[AUDIT] pipeline-steps updated by ${adminId ?? 'unknown'}: [${changed}]`);

    await c.env.DB.prepare(
      `INSERT OR REPLACE INTO ai_config (key, value) VALUES ('pipeline_steps', ?)`
    ).bind(JSON.stringify(steps)).run();

    return c.json({ success: true, message: 'Pipeline configuration updated' });
  } catch (error) {
    console.error('Admin pipeline-steps PUT error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to update pipeline configuration' }, 500);
  }
});

// =============================================
// GET /pipeline-branches - Pipeline branch configuration
// =============================================

adminAiRoutes.get('/pipeline-branches', async (c) => {
  try {
    const row = await c.env.DB.prepare(
      `SELECT value FROM ai_config WHERE key = 'pipeline_branches'`
    ).first<{ value: string }>();

    const branches: BranchConfig[] = row ? JSON.parse(row.value) : [];
    return c.json({ success: true, data: branches });
  } catch (error) {
    console.error('Admin pipeline-branches GET error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load branch configuration' }, 500);
  }
});

// =============================================
// PUT /pipeline-branches - Update pipeline branch configuration
// =============================================

const branchConfigSchema = z.object({
  id: z.string(),
  branches: z.array(z.array(z.string())),
  fusionStep: z.string(),
});

adminAiRoutes.put('/pipeline-branches', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = z.object({ branches: z.array(branchConfigSchema) }).safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }

  try {
    const { branches } = parseResult.data;

    const validIds = new Set(Object.keys(STEP_REGISTRY));
    for (const branch of branches) {
      for (const path of branch.branches) {
        for (const stepId of path) {
          if (!validIds.has(stepId)) {
            return c.json(
              { success: false, error: 'ValidationError', message: `Invalid step ID in branch: ${stepId}` },
              400
            );
          }
        }
      }
      if (!validIds.has(branch.fusionStep)) {
        return c.json(
          { success: false, error: 'ValidationError', message: `Invalid fusion step: ${branch.fusionStep}` },
          400
        );
      }
    }

    const adminId = c.get('userId') as string | undefined;
    console.info(`[AUDIT] pipeline-branches updated by ${adminId ?? 'unknown'}: ${JSON.stringify(branches)}`);

    await c.env.DB.prepare(
      `INSERT OR REPLACE INTO ai_config (key, value) VALUES ('pipeline_branches', ?)`
    ).bind(JSON.stringify(branches)).run();

    return c.json({ success: true, message: 'Branch configuration updated' });
  } catch (error) {
    console.error('Admin pipeline-branches PUT error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to update branch configuration' }, 500);
  }
});

// =============================================
// GET /metrics - Long-term trend metrics
// =============================================

const VALID_RANGES = ['7d', '30d', '90d'] as const;
type MetricsRange = (typeof VALID_RANGES)[number];
const RANGE_DAYS: Record<MetricsRange, number> = { '7d': 7, '30d': 30, '90d': 90 };

adminAiRoutes.get('/metrics', async (c) => {
  try {
    const rangeParam = (c.req.query('range') ?? '30d') as string;
    if (!VALID_RANGES.includes(rangeParam as MetricsRange)) {
      return c.json(
        {
          success: false,
          error: 'InvalidParameter',
          message: `Invalid range parameter. Valid values: ${VALID_RANGES.join(', ')}`,
        },
        400
      );
    }
    const range = rangeParam as MetricsRange;
    const days = RANGE_DAYS[range];

    const [dailyBasicRows, cacheTypeRows, queryTypeRows, latencyPercentileRows] = await Promise.all([
      c.env.DB.prepare(`
        SELECT date(created_at) as date,
          COUNT(*) as query_count,
          AVG(CASE WHEN embedding_ms IS NOT NULL THEN latency_ms END) as avg_latency_noncache,
          AVG(groundedness_score) as avg_groundedness,
          AVG(auto_score) as avg_auto_score,
          AVG(CASE WHEN feedback_score IS NOT NULL THEN feedback_score END) as avg_feedback_score,
          SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) as cache_hits,
          SUM(CASE WHEN cache_hit = 0 THEN 1 ELSE 0 END) as cache_misses
        FROM ai_query_logs
        WHERE created_at >= datetime('now', '-' || ? || ' days')
        GROUP BY date(created_at) ORDER BY date ASC
      `).bind(days).all<{
        date: string; query_count: number; avg_latency_noncache: number | null;
        avg_groundedness: number | null; avg_auto_score: number | null;
        avg_feedback_score: number | null; cache_hits: number; cache_misses: number;
      }>(),
      c.env.DB.prepare(`
        SELECT date(created_at) as date,
          SUM(CASE WHEN cache_hit = 1 AND COALESCE(json_extract(pipeline_trace, '$.cache.type'), 'kv') = 'kv' THEN 1 ELSE 0 END) as kv_hits,
          SUM(CASE WHEN cache_hit = 1 AND json_extract(pipeline_trace, '$.cache.type') = 'semantic' THEN 1 ELSE 0 END) as semantic_hits
        FROM ai_query_logs
        WHERE created_at >= datetime('now', '-' || ? || ' days')
        GROUP BY date(created_at) ORDER BY date ASC
      `).bind(days).all<{ date: string; kv_hits: number; semantic_hits: number }>(),
      c.env.DB.prepare(`
        SELECT date(created_at) as date, query_type, COUNT(*) as count
        FROM ai_query_logs
        WHERE created_at >= datetime('now', '-' || ? || ' days')
        GROUP BY date(created_at), query_type ORDER BY date ASC
      `).bind(days).all<{ date: string; query_type: string | null; count: number }>(),
      c.env.DB.prepare(`
        SELECT date(created_at) as date, embedding_ms, retrieval_ms, generation_ms, latency_ms
        FROM ai_query_logs
        WHERE created_at >= datetime('now', '-' || ? || ' days') AND embedding_ms IS NOT NULL
        ORDER BY date(created_at) ASC
      `).bind(days).all<{ date: string; embedding_ms: number; retrieval_ms: number; generation_ms: number; latency_ms: number }>(),
    ]);

    const cacheTypeMap = new Map(cacheTypeRows.results.map((r) => [r.date, r]));

    const queryTypeMap = new Map<string, Record<string, number>>();
    for (const row of queryTypeRows.results) {
      if (!queryTypeMap.has(row.date)) {
        queryTypeMap.set(row.date, { simple: 0, complex: 0, 'general-knowledge': 0, guardrails_blocked: 0 });
      }
      const dayTypes = queryTypeMap.get(row.date)!;
      const key = row.query_type ?? 'simple';
      dayTypes[key] = (dayTypes[key] ?? 0) + row.count;
    }

    const latencyByDate = new Map<string, { embedding: number[]; retrieval: number[]; generation: number[]; total: number[] }>();
    for (const row of latencyPercentileRows.results) {
      if (!latencyByDate.has(row.date)) {
        latencyByDate.set(row.date, { embedding: [], retrieval: [], generation: [], total: [] });
      }
      const d = latencyByDate.get(row.date)!;
      d.embedding.push(row.embedding_ms);
      d.retrieval.push(row.retrieval_ms);
      d.generation.push(row.generation_ms);
      d.total.push(row.latency_ms);
    }

    const percentile = (arr: number[], pct: number): number | null => {
      if (arr.length === 0) return null;
      const sorted = [...arr].sort((a, b) => a - b);
      const idx = Math.max(0, Math.ceil(sorted.length * pct) - 1);
      return sorted[idx];
    };

    const daily = dailyBasicRows.results.map((row) => {
      const ct = cacheTypeMap.get(row.date);
      const qt = queryTypeMap.get(row.date) ?? { simple: 0, complex: 0, 'general-knowledge': 0, guardrails_blocked: 0 };
      const ld = latencyByDate.get(row.date);
      const total = row.query_count;
      const hitRate = total > 0 ? Math.round((row.cache_hits / total) * 100) / 100 : 0;

      return {
        date: row.date,
        query_count: row.query_count,
        latency: {
          embedding_p50: ld ? percentile(ld.embedding, 0.5) : null,
          embedding_p95: ld ? percentile(ld.embedding, 0.95) : null,
          retrieval_p50: ld ? percentile(ld.retrieval, 0.5) : null,
          retrieval_p95: ld ? percentile(ld.retrieval, 0.95) : null,
          generation_p50: ld ? percentile(ld.generation, 0.5) : null,
          generation_p95: ld ? percentile(ld.generation, 0.95) : null,
          total_p50: ld ? percentile(ld.total, 0.5) : null,
          total_p95: ld ? percentile(ld.total, 0.95) : null,
        },
        quality: {
          avg_groundedness: row.avg_groundedness != null ? Math.round(row.avg_groundedness * 100) / 100 : null,
          avg_auto_score: row.avg_auto_score != null ? Math.round(row.avg_auto_score * 10) / 10 : null,
          avg_feedback_score: row.avg_feedback_score != null ? Math.round(row.avg_feedback_score * 10) / 10 : null,
        },
        cache: {
          hit_rate: hitRate,
          kv_hits: ct?.kv_hits ?? 0,
          semantic_hits: ct?.semantic_hits ?? 0,
          misses: row.cache_misses,
        },
        query_types: qt,
        anomalies: [] as string[],
      };
    });

    // Z-score anomaly detection
    const ANOMALY_METRICS: Array<{
      key: string;
      extract: (d: (typeof daily)[number]) => number | null;
    }> = [
      { key: 'latency.total_p95',       extract: (d) => d.latency.total_p95 },
      { key: 'latency.generation_p95',  extract: (d) => d.latency.generation_p95 },
      { key: 'quality.avg_groundedness',extract: (d) => d.quality.avg_groundedness },
      { key: 'quality.avg_auto_score',  extract: (d) => d.quality.avg_auto_score },
      { key: 'cache.hit_rate',          extract: (d) => d.cache.hit_rate },
    ];

    for (let i = 0; i < daily.length; i++) {
      const day = daily[i];
      if (day.query_count < 5) continue;

      for (const metric of ANOMALY_METRICS) {
        const currentVal = metric.extract(day);
        if (currentVal == null) continue;

        const window: number[] = [];
        for (let j = Math.max(0, i - 7); j < i; j++) {
          if (daily[j].query_count < 5) continue;
          const v = metric.extract(daily[j]);
          if (v != null) window.push(v);
        }
        if (window.length < 3) continue;

        const mean = window.reduce((s, v) => s + v, 0) / window.length;
        const variance = window.reduce((s, v) => s + (v - mean) ** 2, 0) / window.length;
        const stddev = Math.sqrt(variance);
        if (stddev === 0) continue;

        const zScore = Math.abs(currentVal - mean) / stddev;
        if (zScore > 2) {
          day.anomalies.push(metric.key);
        }
      }
    }

    const summaryRow = await c.env.DB.prepare(`
      SELECT COUNT(*) as total_queries,
        AVG(latency_ms) as avg_latency_ms,
        AVG(groundedness_score) as avg_groundedness,
        CAST(SUM(CASE WHEN cache_hit = 1 THEN 1 ELSE 0 END) AS REAL) / NULLIF(COUNT(*), 0) as cache_hit_rate
      FROM ai_query_logs
      WHERE created_at >= datetime('now', '-' || ? || ' days')
    `).bind(days).first<{
      total_queries: number;
      avg_latency_ms: number | null;
      avg_groundedness: number | null;
      cache_hit_rate: number | null;
    }>();

    return c.json({
      success: true,
      data: {
        range,
        daily,
        summary: {
          total_queries: summaryRow?.total_queries ?? 0,
          avg_latency_ms: summaryRow?.avg_latency_ms != null ? Math.round(summaryRow.avg_latency_ms) : null,
          avg_groundedness: summaryRow?.avg_groundedness != null ? Math.round(summaryRow.avg_groundedness * 100) / 100 : null,
          cache_hit_rate: summaryRow?.cache_hit_rate != null ? Math.round(summaryRow.cache_hit_rate * 100) / 100 : null,
        },
      },
    });
  } catch (error) {
    console.error('Admin metrics error:', error);
    return c.json({ success: false, error: 'DatabaseError', message: 'Failed to load trend metrics' }, 500);
  }
});

export default adminAiRoutes;
