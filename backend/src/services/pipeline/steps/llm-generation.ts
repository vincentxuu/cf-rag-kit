import { PipelineStep, PipelineContext, LLMResponse } from '../types';
import { checkOutput } from '../../../utils/guardrails';
import { buildPersonalizedSystemPrompt } from '../../personalization';
import { extractMemoriesFromQuery } from '../../memory-extractor';
import { parseSuggestedQuestions } from '../utils';

// Extract LLM response text — compatible with both Workers AI standard format
// (response field) and OpenAI chat completions format (choices[0].message.content)
function extractLLMResponse(result: unknown): string {
  const r = result as Record<string, unknown>;
  if (typeof r.response === 'string' && r.response) return r.response;
  const choices = r.choices as Array<{ message?: { content?: string } }> | undefined;
  const content = choices?.[0]?.message?.content;
  if (typeof content === 'string' && content) return content;
  const thinking = r.thinking;
  if (typeof thinking === 'string' && thinking) return thinking;
  return '';
}

export const llmGenerationStep: PipelineStep = {
  id: 'llm-generation',
  name: 'LLM Answer Generation',
  description: 'Generate an answer using RAG context, including general-knowledge path and streaming mode',
  phase: 'generation',
  defaultEnabled: true,
  defaultOrder: 11,
  requires: [],
  provides: ['answer', 'rawAnswer', 'suggestedQuestions', 'parsedAnswer'],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { env, request, pipelineConfig, prompts, gatewayOptions, tokenBreakdown, trace, queryService } = ctx;
    const { query } = request;

    const effectiveLlmModel = ctx.effectiveLlmModel ?? pipelineConfig.llm_model;

    // Qwen3 thinking models require budget_tokens: 0 to disable thinking mode
    const isQwen3Model = effectiveLlmModel.toLowerCase().includes('qwen3');

    // General-knowledge path
    if (ctx.queryType === 'general-knowledge') {
      const gkPersonalized = buildPersonalizedSystemPrompt(ctx.memorySummary ?? null, ctx.activityContext ?? null, ctx.expertiseLevel ?? null, prompts['GENERAL_KNOWLEDGE_SYSTEM_PROMPT']);
      const gkParams = isQwen3Model
        ? { messages: [{ role: 'user', content: gkPersonalized + '\n\n' + query }], max_tokens: pipelineConfig.max_tokens_gk, budget_tokens: 0 }
        : { messages: [{ role: 'system', content: gkPersonalized }, { role: 'user', content: query }], max_tokens: pipelineConfig.max_tokens_gk };
      const llmResult = (await env.AI.run(
        effectiveLlmModel,
        gkParams,
        gatewayOptions
      )) as LLMResponse;
      const rawAnswer = extractLLMResponse(llmResult) || 'Sorry, unable to generate a response. Please try again.';
      const { answer: rawGkAnswer, suggested_questions } = parseSuggestedQuestions(rawAnswer);
      const { output: gkFiltered, trace: gkOutputTrace } = checkOutput(rawGkAnswer, pipelineConfig.max_output_length, pipelineConfig.system_prompt_leakage_patterns);
      const answer = gkFiltered || 'Sorry, unable to generate a response. Please try again.';
      trace.guardrails_output = gkOutputTrace;

      if (llmResult.usage) {
        tokenBreakdown.main_generation = { ...llmResult.usage, model: effectiveLlmModel, estimated: false };
      } else {
        const estP = Math.ceil((gkPersonalized.length + query.length) / 2);
        const estC = Math.ceil(answer.length / 2);
        tokenBreakdown.main_generation = { prompt_tokens: estP, completion_tokens: estC, total_tokens: estP + estC, model: effectiveLlmModel, estimated: true };
      }
      if (Object.keys(tokenBreakdown).length > 0) trace.token_breakdown = tokenBreakdown;

      // Circuit Breaker: record success on LLM generation
      if (ctx.circuitBreaker) {
        ctx.circuitBreaker.recordSuccess().catch(() => {});
      }

      const totalTokens = Object.values(tokenBreakdown).reduce((sum, v) => {
        if (v && typeof v === 'object' && 'total_tokens' in v) return sum + ((v as { total_tokens: number }).total_tokens ?? 0);
        return sum;
      }, 0);

      if (ctx.userId && ctx.waitUntilCtx) {
        trace.memory_extraction = { triggered: true, async: true };
      } else {
        trace.memory_extraction = { triggered: false, async: false, reason: ctx.userId ? 'no_ctx' : 'anonymous' };
      }

      const queryId = await queryService.logQuery({
        userId: ctx.userId ?? null, query, response: answer, sources: [],
        latencyMs: Date.now() - ctx.startTime, tokenCount: totalTokens > 0 ? totalTokens : (llmResult.usage?.total_tokens ?? Math.ceil((gkPersonalized.length + query.length + answer.length) / 2)),
        queryType: 'general-knowledge', modelUsed: effectiveLlmModel, retrievalScore: 0, selfReflectionTriggered: 0,
        isHighConsumption: (totalTokens || 0) > pipelineConfig.high_consumption_threshold, hydeTriggered: false,
        pipelineTrace: Object.keys(trace).length > 0 ? JSON.stringify(trace) : undefined,
      });

      const response = { answer, sources: [] as import('../../../types').AISource[], query_id: queryId, suggested_questions };
      if (answer !== 'Sorry, unable to generate a response. Please try again.') {
        await env.CACHE.put(ctx.cacheKey, JSON.stringify(response), { expirationTtl: ctx.cacheTtl });
      }

      if (ctx.userId && ctx.waitUntilCtx) {
        const gkGatewayOpts = env.AI_GATEWAY_SLUG ? { gateway: { id: env.AI_GATEWAY_SLUG } } : undefined;
        ctx.waitUntilCtx.waitUntil(extractMemoriesFromQuery(query, ctx.userId, env.DB, env.AI, gkGatewayOpts));
      }

      ctx.earlyReturn = response;
      return ctx;
    }

    // RAG path (including hybrid branch)
    const context = ctx.queryType === 'hybrid' && ctx.sqlContext ? ctx.sqlContext : ctx.context ?? 'No relevant documents found.';
    const prompt = prompts['QUERY_TEMPLATE']
      .replace('{context}', context)
      .replace('{query}', query);

    const recentHistory = ctx.recentHistory;
    const historyLLMMessages = recentHistory.slice(-pipelineConfig.chat_history_depth).map((m) => ({
      role: m.role as 'user' | 'assistant',
      content: m.role === 'assistant' ? m.content.slice(0, pipelineConfig.assistant_history_truncate) : m.content,
    }));

    const personalizedSystemPrompt = buildPersonalizedSystemPrompt(ctx.memorySummary ?? null, ctx.activityContext ?? null, ctx.expertiseLevel ?? null, prompts['SYSTEM_PROMPT']);
    const llmMessages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }> = [
      { role: 'system' as const, content: personalizedSystemPrompt },
      ...historyLLMMessages,
      { role: 'user' as const, content: prompt },
    ];
    ctx.llmMessages = llmMessages;

    let rawLLMAnswer: string;
    let llmUsage: LLMResponse['usage'] | undefined;

    if (ctx.streamingMode && ctx.onToken) {
      rawLLMAnswer = await queryService.streamLLMGeneration(effectiveLlmModel, llmMessages, pipelineConfig.max_tokens_generation, gatewayOptions, ctx.onToken);
      if (!rawLLMAnswer) rawLLMAnswer = 'Sorry, unable to generate a response. Please try again.';
    } else {
      const ragParams = isQwen3Model
        ? { messages: llmMessages, max_tokens: pipelineConfig.max_tokens_generation, budget_tokens: 0 }
        : { messages: llmMessages, max_tokens: pipelineConfig.max_tokens_generation };
      const llmResult = (await (env.AI.run as Function)(
        effectiveLlmModel,
        ragParams,
        gatewayOptions
      )) as LLMResponse & { thinking?: string };
      rawLLMAnswer = extractLLMResponse(llmResult) || 'Sorry, unable to generate a response. Please try again.';
      llmUsage = llmResult.usage;
    }

    if (llmUsage) {
      tokenBreakdown.main_generation = { ...llmUsage, model: effectiveLlmModel, estimated: false };
    } else {
      const msgLen = llmMessages.reduce((sum, m) => sum + m.content.length, 0);
      const estP = Math.ceil(msgLen / 2);
      const estC = Math.ceil(rawLLMAnswer.length / 2);
      tokenBreakdown.main_generation = { prompt_tokens: estP, completion_tokens: estC, total_tokens: estP + estC, model: effectiveLlmModel, estimated: true };
    }

    // Circuit Breaker: record success on LLM generation
    if (ctx.circuitBreaker) {
      ctx.circuitBreaker.recordSuccess().catch(() => {});
    }

    ctx.rawAnswer = rawLLMAnswer;
    let { answer: parsedAnswer, suggested_questions } = parseSuggestedQuestions(rawLLMAnswer);

    if (trace.generation && suggested_questions.length > 0) {
      (trace.generation as Record<string, unknown>).suggested_questions = suggested_questions;
    }
    if (!parsedAnswer) {
      parsedAnswer = 'Sorry, unable to generate a response at this time. Please rephrase your question or try again later.';
    }

    ctx.parsedAnswer = parsedAnswer;
    ctx.suggestedQuestions = suggested_questions;

    // Detect cannot-answer conditions
    const cannotAnswer =
      parsedAnswer.includes('outside my knowledge base') ||
      parsedAnswer.includes('No matching information') ||
      parsedAnswer.includes('no relevant documents');

    ctx.cannotAnswer = cannotAnswer;
    const finalSources = cannotAnswer ? [] : (ctx.sources ?? []);
    ctx.sources = finalSources;

    // Inject document links if sources are available
    const answer = !cannotAnswer && finalSources.length > 0
      ? queryService.injectRouteLinks(parsedAnswer, finalSources)
      : parsedAnswer;

    ctx.answer = answer;

    return ctx;
  },
};
