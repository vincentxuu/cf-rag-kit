import { PipelineStep, PipelineContext, LLMResponse } from '../types';
import { TextToSqlService, SqlExecutionError } from '../../text-to-sql';
import { SQL_RESULT_ASSEMBLY_PROMPT } from '../../../utils/ai-prompts';

export const textToSqlStep: PipelineStep = {
  id: 'text-to-sql',
  name: 'Text-to-SQL Direct Query',
  description: 'Execute SQL template queries for count/stats/filter questions, or fetch hybrid candidates',
  phase: 'pre-retrieval',
  defaultEnabled: true,
  defaultOrder: 2,
  requires: ['queryType', 'parsedQuery'],
  provides: ['earlyReturn', 'sqlCandidates', 'sqlContext'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['simple', 'complex', 'general-knowledge', 'multi-tool'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { env, request, pipelineConfig } = ctx;
    const { query } = request;

    const sqlService = new TextToSqlService(env.DB, pipelineConfig.sqlTargetTable);

    // Personal activity templates: return early if user is not authenticated
    if (ctx.sqlTemplate && TextToSqlService.isPersonalTemplate(ctx.sqlTemplate) && !ctx.userId) {
      return await loginRequiredResponse(ctx);
    }

    // === SQL path ===
    if (ctx.queryType === 'sql') {
      return await handleSqlPath(ctx, sqlService);
    }

    // === Hybrid path ===
    if (ctx.queryType === 'hybrid') {
      return await handleHybridPath(ctx, sqlService);
    }

    // === Clarification-needed path ===
    if (ctx.queryType === 'clarification-needed') {
      return await handleClarificationPath(ctx);
    }

    return ctx;
  },
};

// SQL path: execute SQL template and assemble natural language answer
async function handleSqlPath(ctx: PipelineContext, sqlService: TextToSqlService): Promise<PipelineContext> {
  const { env, request, pipelineConfig, gatewayOptions, trace, queryService } = ctx;
  const { query } = request;
  const template = ctx.sqlTemplate;

  if (!template || !TextToSqlService.isSupported(template)) {
    return fallbackToRag(ctx, 'no_template');
  }

  try {
    const params = { ...(ctx.sqlParams || {}) } as Record<string, unknown>;

    // Personal activity templates: inject user_id
    if (TextToSqlService.isPersonalTemplate(template)) {
      params.user_id = ctx.userId;
    }

    // List templates: apply response limit
    const isListTemplate = ['LIST_BY_CRITERIA', 'MY_ITEM_LIST', 'ITEMS_WITH_MEDIA'].includes(template);
    if (isListTemplate && params.limit == null) {
      params.limit = pipelineConfig.list_response_limit;
    }

    // Execute SQL template
    const result = await sqlService.execute(template, params);

    if (result.rows.length === 0) {
      // Personal template with empty results: return friendly message without RAG fallback (avoid hallucination)
      if (TextToSqlService.isPersonalTemplate(template)) {
        return await emptyPersonalResponse(ctx, template);
      }
      return fallbackToRag(ctx, 'empty_result');
    }

    // Assemble natural language answer using lightweight LLM
    // For list templates: strip content field to avoid oversized payloads; adjust max_tokens dynamically
    const assemblyRows = isListTemplate
      ? result.rows.map(({ content, ...rest }) => rest)
      : result.rows;
    const assemblyMaxTokens = Math.min(200 + result.rows.length * 30, 2000);

    const assemblyPrompt = SQL_RESULT_ASSEMBLY_PROMPT
      .replace('{query}', query)
      .replace('{count}', String(result.rows.length))
      .replace('{results}', JSON.stringify(assemblyRows, null, 2));

    const llmResult = (await env.AI.run(
      pipelineConfig.lightweight_model,
      { messages: [{ role: 'user', content: assemblyPrompt }], max_tokens: assemblyMaxTokens },
      gatewayOptions,
    )) as LLMResponse;

    const answer = llmResult.response || formatFallback(result.rows, template);

    // Track token usage
    if (llmResult.usage) {
      ctx.tokenBreakdown.text_to_sql = { ...llmResult.usage, model: pipelineConfig.lightweight_model, estimated: false };
    } else {
      const estP = Math.ceil(assemblyPrompt.length / 2);
      const estC = Math.ceil(answer.length / 2);
      ctx.tokenBreakdown.text_to_sql = { prompt_tokens: estP, completion_tokens: estC, total_tokens: estP + estC, model: pipelineConfig.lightweight_model, estimated: true };
    }

    trace.text_to_sql = {
      template,
      row_count: result.rows.length,
      path: 'sql',
    };

    // Write tokenBreakdown to trace (earlyReturn bypasses engine's postPipelineProcessing)
    if (Object.keys(ctx.tokenBreakdown).length > 0) {
      trace.token_breakdown = ctx.tokenBreakdown;
    }

    // Log query using total token sum across all stages
    const totalTokens = Object.values(ctx.tokenBreakdown).reduce((sum, v) => {
      if (v && typeof v === 'object' && 'total_tokens' in v) return sum + ((v as { total_tokens: number }).total_tokens ?? 0);
      return sum;
    }, 0);
    const queryId = await queryService.logQuery({
      userId: ctx.userId ?? null, query, response: answer,
      sources: [], latencyMs: Date.now() - ctx.startTime, tokenCount: totalTokens > 0 ? totalTokens : (llmResult.usage?.total_tokens ?? null),
      queryType: 'sql', modelUsed: pipelineConfig.lightweight_model,
      retrievalScore: 0, selfReflectionTriggered: 0,
      pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
    });

    // KV cache (personal templates are not cached — data varies per user)
    const response = {
      answer,
      sources: [] as import('../../../types').AISource[],
      query_id: queryId,
      suggested_questions: [] as string[],
      query_route: 'sql' as const,
    };
    if (!TextToSqlService.isPersonalTemplate(template)) {
      await env.CACHE.put(ctx.cacheKey, JSON.stringify(response), { expirationTtl: ctx.cacheTtl });
    }

    ctx.earlyReturn = response;
    return ctx;
  } catch (err) {
    if (err instanceof Error && err.message === 'LOGIN_REQUIRED') {
      return await loginRequiredResponse(ctx);
    }
    ctx.trace.sql_error = err instanceof Error ? err.message : String(err);
    return fallbackToRag(ctx, err instanceof SqlExecutionError ? 'sql_error' : 'unknown_error');
  }
}

// Hybrid path: fetch candidate set (personal templates not supported)
async function handleHybridPath(ctx: PipelineContext, sqlService: TextToSqlService): Promise<PipelineContext> {
  if (ctx.sqlTemplate && TextToSqlService.isPersonalTemplate(ctx.sqlTemplate)) {
    return fallbackToRag(ctx, 'personal_template_not_supported_in_hybrid');
  }

  const { trace } = ctx;
  const params = { ...(ctx.sqlParams || {}) } as Record<string, unknown>;

  try {
    const candidates = await sqlService.queryCandidates(params);

    if (candidates.length === 0) {
      return fallbackToRag(ctx, 'empty_candidates');
    }

    // Format candidates as context text
    const sqlContext = candidates.map((r) => {
      const parts = [`Title: ${r.title ?? r.id}`];
      if (r.category) parts.push(`Category: ${r.category}`);
      if (r.tags) parts.push(`Tags: ${r.tags}`);
      if (r.content) parts.push(`Content: ${(r.content as string).slice(0, 100)}`);
      return parts.join(', ');
    }).join('\n');

    ctx.sqlCandidates = candidates;
    ctx.sqlContext = sqlContext;

    const contextPreview = sqlContext.length > 1200 ? `${sqlContext.slice(0, 1200)}…` : sqlContext;
    trace.text_to_sql = {
      path: 'hybrid',
      candidate_count: candidates.length,
      context_preview: contextPreview,
    };

    return ctx;
  } catch (err) {
    ctx.trace.hybrid_error = err instanceof Error ? err.message : String(err);
    return fallbackToRag(ctx, 'hybrid_error');
  }
}

// Clarification path: assemble a clarification response
async function handleClarificationPath(ctx: PipelineContext): Promise<PipelineContext> {
  const { request, trace, queryService } = ctx;
  const { query } = request;

  let answer: string;
  let options: string[];

  if (ctx.clarificationType === 'intent') {
    answer = 'Could you clarify what you are looking for?\nA. List items matching criteria\nB. Personalized recommendations';
    options = ['A. List items', 'B. Personalized recommendations'];
  } else {
    // missing-context
    answer = 'Which collection or category are you asking about?';
    options = [];
  }

  trace.text_to_sql = {
    path: 'clarification',
    clarification_type: ctx.clarificationType,
  };

  const queryId = await queryService.logQuery({
    userId: ctx.userId ?? null, query, response: answer,
    sources: [], latencyMs: Date.now() - ctx.startTime, tokenCount: 0,
    queryType: 'clarification-needed', modelUsed: ctx.effectiveLlmModel,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  });

  // Clarification responses depend on query context — intentionally not cached
  ctx.earlyReturn = {
    answer,
    sources: [],
    query_id: queryId,
    suggested_questions: [],
    clarification_needed: true,
    clarification_options: options,
    query_route: 'clarification',
  };

  return ctx;
}

// Not authenticated response
async function loginRequiredResponse(ctx: PipelineContext): Promise<PipelineContext> {
  const { request, trace, queryService } = ctx;
  const queryId = await queryService.logQuery({
    userId: null, query: request.query, response: 'Please log in to access your personal activity records.',
    sources: [], latencyMs: Date.now() - ctx.startTime, tokenCount: 0,
    queryType: 'sql', modelUsed: ctx.effectiveLlmModel,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  });
  ctx.earlyReturn = {
    answer: 'Please log in to access your personal activity records.',
    sources: [],
    query_id: queryId,
    suggested_questions: [],
    query_route: 'sql',
  };
  return ctx;
}

// Personal template empty result: return friendly message without RAG fallback
async function emptyPersonalResponse(ctx: PipelineContext, template: string): Promise<PipelineContext> {
  const { request, trace, queryService } = ctx;

  const messageMap: Record<string, string> = {
    MY_ITEM_COUNT: 'You have no activity records yet.',
    MY_ITEM_LIST: 'You have no activity records yet. Start exploring the knowledge base!',
    MY_HIGHEST_RATED: 'You have not rated any items yet.',
  };
  const answer = messageMap[template] ?? 'No personal records found.';

  trace.text_to_sql = { template, row_count: 0, path: 'sql', empty_personal: true };

  const queryId = await queryService.logQuery({
    userId: ctx.userId ?? null, query: request.query, response: answer,
    sources: [], latencyMs: Date.now() - ctx.startTime, tokenCount: 0,
    queryType: 'sql', modelUsed: ctx.effectiveLlmModel,
    pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
  });

  ctx.earlyReturn = {
    answer,
    sources: [],
    query_id: queryId,
    suggested_questions: [],
    query_route: 'sql' as const,
  };
  return ctx;
}

// Programmatic fallback formatter (used if LLM assembly fails)
function formatFallback(rows: Record<string, unknown>[], template: string): string {
  if (rows.length === 0) return 'No matching records found.';

  // Count template
  if (template === 'COUNT_ITEMS' || template === 'RANK_BY_COUNT') {
    const count = (rows[0] as { count?: number })?.count ?? rows.length;
    return `There are ${count} items.`;
  }

  // List template: format as markdown list
  const lines = rows.map((r) => {
    const title = (r.title ?? r.id) as string;
    const category = r.category as string | null;
    const parts = [title];
    if (category) parts.push(`(${category})`);
    return `- ${parts.join(' ')}`;
  });

  return `Found ${rows.length} item(s):\n\n${lines.join('\n')}`;
}

// Fallback: revert to complex query type and continue with RAG pipeline
function fallbackToRag(ctx: PipelineContext, reason: string): PipelineContext {
  ctx.queryType = 'complex';
  ctx.trace.sql_fallback = true;
  ctx.trace.sql_fallback_reason = reason;
  return ctx;
}
