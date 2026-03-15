import { AIAskResponse } from '../../types';
import {
  PipelineContext,
  PipelineStep,
  PipelineStepConfig,
  PipelineConfig,
  PipelinePhase,
  PHASE_ORDER,
  SkipCondition,
  StepId,
  BranchConfig,
} from './types';
import { STEP_REGISTRY, getDefaultStepConfigs } from './registry';
import { withTimeout, TimeoutError } from '../../utils/timeout';

// Step implementation imports — populated in Task 9
import { semanticCacheStep } from './steps/semantic-cache';
import { toolSelectionStep } from './steps/tool-selection';
import { hydeStep } from './steps/hyde';
import { multiQueryStep } from './steps/multi-query';
import { filterBuildStep } from './steps/filter-build';
import { embeddingStep } from './steps/embedding';
import { hybridSearchStep } from './steps/hybrid-search';
import { crossEncoderStep } from './steps/cross-encoder';
import { mmrStep } from './steps/mmr';
import { sourceAssemblyStep } from './steps/source-assembly';
import { llmGenerationStep } from './steps/llm-generation';
import { judgeStep } from './steps/judge';
import { selfReflectionStep } from './steps/self-reflection';
import { textToSqlStep } from './steps/text-to-sql';

const STEP_MAP: Record<StepId, PipelineStep> = {
  'semantic-cache': semanticCacheStep,
  'tool-selection': toolSelectionStep,
  'text-to-sql': textToSqlStep,
  'hyde': hydeStep,
  'multi-query': multiQueryStep,
  'filter-build': filterBuildStep,
  'embedding': embeddingStep,
  'hybrid-search': hybridSearchStep,
  'cross-encoder': crossEncoderStep,
  'mmr': mmrStep,
  'source-assembly': sourceAssemblyStep,
  'llm-generation': llmGenerationStep,
  'judge': judgeStep,
  'self-reflection': selfReflectionStep,
};

function sumTokenBreakdown(tb: Record<string, unknown>): number {
  let total = 0;
  for (const v of Object.values(tb)) {
    if (Array.isArray(v)) {
      for (const item of v) total += (item as { total_tokens?: number }).total_tokens ?? 0;
    } else if (v && typeof v === 'object') {
      total += (v as { total_tokens?: number }).total_tokens ?? 0;
    }
  }
  return total;
}

function getStepTimeout(stepId: StepId, config: PipelineConfig, ctx?: PipelineContext): number {
  switch (stepId) {
    case 'hyde': return config.hyde_timeout_ms;
    case 'multi-query': return config.multi_query_timeout_ms;
    case 'embedding': return config.embedding_timeout_ms;
    case 'hybrid-search': {
      // Plan-and-Execute path needs more time (planning + execution + synthesis)
      const strategy = config.rag_strategy === 'auto'
        ? (ctx?.strategyHint ?? 'baseline')
        : config.rag_strategy;
      if (strategy === 'plan-execute') {
        return config.planning_timeout_ms + config.synthesis_timeout_ms
          + config.plan_execute_max_steps * config.plan_step_timeout_ms;
      }
      return config.search_timeout_ms;
    }
    case 'llm-generation': return config.generation_timeout_ms;
    case 'judge': return config.judge_timeout_ms;
    case 'self-reflection': return config.judge_timeout_ms;
    default: return 0;
  }
}

export class PipelineEngine {
  private env: { DB: D1Database; CACHE: KVNamespace };

  constructor(env: { DB: D1Database; CACHE: KVNamespace }) {
    this.env = env;
  }

  // Load pipeline step configurations from ai_config
  private async loadStepConfigs(): Promise<PipelineStepConfig[]> {
    try {
      const row = await this.env.DB.prepare(
        `SELECT value FROM ai_config WHERE key = 'pipeline_steps'`
      ).first<{ value: string }>();
      if (row?.value) {
        const stored = JSON.parse(row.value) as PipelineStepConfig[];
        // Auto-merge steps that exist in registry but not in stored config
        const storedIds = new Set(stored.map((s) => s.id));
        const defaults = getDefaultStepConfigs();
        for (const def of defaults) {
          if (!storedIds.has(def.id)) {
            stored.push(def);
          }
        }
        return stored;
      }
    } catch (err) {
      console.error('[PipelineEngine] loadStepConfigs failed, using defaults:', err);
    }
    return getDefaultStepConfigs();
  }

  // Load branch configurations from ai_config
  private async loadBranchConfigs(): Promise<BranchConfig[]> {
    try {
      const row = await this.env.DB.prepare(
        `SELECT value FROM ai_config WHERE key = 'pipeline_branches'`
      ).first<{ value: string }>();
      if (row?.value) {
        return JSON.parse(row.value) as BranchConfig[];
      }
    } catch (err) {
      console.error('[PipelineEngine] loadBranchConfigs failed:', err);
    }
    return [];
  }

  // Dependency validation: check that all enabled steps' requires are satisfied by preceding steps' provides
  static validateDependencies(configs: PipelineStepConfig[]): { valid: boolean; errors: string[] } {
    const enabledSteps = configs
      .filter((c) => c.enabled)
      .sort((a, b) => {
        const metaA = STEP_REGISTRY.find((s) => s.id === a.id);
        const metaB = STEP_REGISTRY.find((s) => s.id === b.id);
        if (!metaA || !metaB) return 0;
        const phaseA = PHASE_ORDER.indexOf(metaA.phase);
        const phaseB = PHASE_ORDER.indexOf(metaB.phase);
        if (phaseA !== phaseB) return phaseA - phaseB;
        return a.order - b.order;
      });

    const errors: string[] = [];
    const providedFields = new Set<string>();
    // Fields available in context at initialization
    const initialFields = ['env', 'request', 'pipelineConfig', 'prompts', 'trace', 'tokenBreakdown', 'queryService', 'startTime', 'cacheKey', 'recentHistory', 'isAnonymousNoHistory', 'earlyQueryVector', 'memorySummary', 'activityContext', 'expertiseLevel', 'streamingMode', 'vectorFilter', 'hydeDoc', 'expandedQueries'];
    for (const f of initialFields) providedFields.add(f);

    for (const config of enabledSteps) {
      const meta = STEP_REGISTRY.find((s) => s.id === config.id);
      if (!meta) continue;

      for (const req of meta.requires) {
        if (!providedFields.has(req as string)) {
          errors.push(`Step "${meta.id}" requires "${String(req)}" but no preceding enabled step provides it`);
        }
      }
      for (const prov of meta.provides) {
        providedFields.add(prov as string);
      }
    }

    return { valid: errors.length === 0, errors };
  }

  // Evaluate skipWhen conditions
  private evaluateSkipWhen(conditions: SkipCondition[] | undefined, ctx: PipelineContext): { skip: boolean; reason?: string } {
    if (!conditions || conditions.length === 0) return { skip: false };

    for (const cond of conditions) {
      const fieldValue = ctx[cond.field];
      let matches = false;

      switch (cond.operator) {
        case 'eq':
          matches = fieldValue === cond.value;
          break;
        case 'neq':
          matches = fieldValue !== cond.value;
          break;
        case 'in':
          matches = Array.isArray(cond.value) && (cond.value as unknown[]).includes(fieldValue);
          break;
      }

      if (matches) {
        return { skip: true, reason: `skipWhen: ${String(cond.field)} ${cond.operator} ${String(cond.value)}` };
      }
    }

    return { skip: false };
  }

  // Deep-clone a branch context (prevents shared references between parallel branches)
  private cloneBranchContext(ctx: PipelineContext): PipelineContext {
    return {
      ...ctx,
      trace: { ...ctx.trace },
      tokenBreakdown: { ...ctx.tokenBreakdown },
      // Shallow-copy array fields
      recentHistory: [...ctx.recentHistory],
      expandedQueries: ctx.expandedQueries ? [...ctx.expandedQueries] : undefined,
      expandedVectors: ctx.expandedVectors ? ctx.expandedVectors.map((v) => [...v]) : undefined,
      candidateMatches: ctx.candidateMatches ? [...ctx.candidateMatches] : undefined,
      scoredCandidates: ctx.scoredCandidates ? [...ctx.scoredCandidates] : undefined,
      rerankedMatches: ctx.rerankedMatches ? [...ctx.rerankedMatches] : undefined,
      sources: ctx.sources ? [...ctx.sources] : undefined,
      suggestedQuestions: ctx.suggestedQuestions ? [...ctx.suggestedQuestions] : undefined,
      // Deep-copy Map fields
      documents: ctx.documents ? new Map(ctx.documents) : undefined,
      popularityMap: ctx.popularityMap ? new Map(ctx.popularityMap) : undefined,
      // Shallow-copy Record fields
      vectorFilter: ctx.vectorFilter ? { ...ctx.vectorFilter } : undefined,
      prompts: { ...ctx.prompts },
    };
  }

  // Clear outputs from the specified phase and all subsequent phases
  private clearPhaseOutputs(ctx: PipelineContext, fromPhase: PipelinePhase): void {
    const startIdx = PHASE_ORDER.indexOf(fromPhase);
    for (let i = startIdx; i < PHASE_ORDER.length; i++) {
      const phase = PHASE_ORDER[i];
      for (const meta of STEP_REGISTRY) {
        if (meta.phase === phase) {
          for (const field of meta.provides) {
            delete (ctx as unknown as Record<string, unknown>)[field as string];
          }
        }
      }
    }
  }

  // Phase transition cleanup: release large intermediate data that is no longer needed
  private cleanupCompletedPhase(ctx: PipelineContext, completedPhase: PipelinePhase): void {
    // Looping may need to jump back — skip cleanup if loops remain
    if (ctx.loopCount < ctx.pipelineConfig.max_pipeline_loops) return;

    switch (completedPhase) {
      case 'retrieval':
        // Embedding vectors have been consumed
        ctx.queryVector = undefined;
        ctx.hydeVector = undefined;
        ctx.expandedVectors = undefined;
        break;
      case 'post-retrieval':
        // Raw candidates have been reranked and are no longer needed
        ctx.candidateMatches = undefined;
        ctx.scoredCandidates = undefined;
        break;
      case 'generation':
        // Document map has been rendered into context text
        ctx.documents = undefined;
        ctx.popularityMap = undefined;
        break;
    }
  }

  // Main execution method
  async run(ctx: PipelineContext): Promise<PipelineContext> {
    const [stepConfigs, branchConfigs] = await Promise.all([
      this.loadStepConfigs(),
      this.loadBranchConfigs(),
    ]);

    // Sort enabled steps by phase + order
    const enabledSteps = stepConfigs
      .filter((c) => c.enabled)
      .map((c) => ({
        config: c,
        step: STEP_MAP[c.id],
        meta: STEP_REGISTRY.find((s) => s.id === c.id)!,
      }))
      .filter((s) => s.step && s.meta)
      .sort((a, b) => {
        const phaseA = PHASE_ORDER.indexOf(a.meta.phase);
        const phaseB = PHASE_ORDER.indexOf(b.meta.phase);
        if (phaseA !== phaseB) return phaseA - phaseB;
        return a.config.order - b.config.order;
      });

    // Pipeline execution trace
    const pipelineExecution: Array<{
      id: string;
      phase: string;
      duration_ms: number;
      skipped?: boolean;
      reason?: string;
      error?: string;
      timeout?: boolean;
    }> = [];

    // Record all disabled steps
    for (const meta of STEP_REGISTRY) {
      const config = stepConfigs.find((c) => c.id === meta.id);
      if (!config || !config.enabled) {
        pipelineExecution.push({
          id: meta.id,
          phase: meta.phase,
          duration_ms: 0,
          skipped: true,
          reason: 'disabled',
        });
      }
    }

    // Fallback: if text-to-sql step is disabled, revert queryType after tool-selection completes
    const textToSqlDisabled = !stepConfigs.find((c) => c.id === 'text-to-sql')?.enabled;

    // Build branch group lookup
    const branchStepSet = new Set<StepId>();
    for (const bc of branchConfigs) {
      for (const branch of bc.branches) {
        for (const stepId of branch) branchStepSet.add(stepId);
      }
    }

    // Execute steps in order (with loopBack support)
    let stepIdx = 0;
    while (stepIdx < enabledSteps.length) {
      const { step, meta, config } = enabledSteps[stepIdx];

      // Branch check: if this step belongs to a branch group, run branching logic
      if (branchStepSet.has(config.id)) {
        const bc = branchConfigs.find((b) =>
          b.branches.some((branch) => branch.includes(config.id))
        );
        if (bc) {
          // Skip all steps in this branch group (branch logic handles them)
          const allBranchStepIds = new Set(bc.branches.flat());
          const branchStart = Date.now();

          // Clone context per branch and run branches in parallel
          const branchPromises = bc.branches.map(async (branchSteps) => {
            const branchCtx = this.cloneBranchContext(ctx);
            for (const bStepId of branchSteps) {
              const bStep = STEP_MAP[bStepId];
              if (bStep) {
                try {
                  await bStep.execute(branchCtx);
                } catch (err) {
                  const errorMsg = err instanceof Error ? err.message : String(err);
                  if (!branchCtx.trace.step_errors) branchCtx.trace.step_errors = [];
                  (branchCtx.trace.step_errors as Array<{ step: string; error: string }>).push({ step: bStepId, error: errorMsg });
                }
              }
            }
            return branchCtx;
          });

          const branchResults = await Promise.all(branchPromises);
          ctx.branchResults = new Map();
          branchResults.forEach((bCtx, i) => {
            ctx.branchResults!.set(String(i), bCtx);
          });

          // Execute the fusion step
          const fusionStep = STEP_MAP[bc.fusionStep];
          if (fusionStep) {
            await fusionStep.execute(ctx);
          }

          const branchDuration = Date.now() - branchStart;
          pipelineExecution.push({
            id: `branch:${bc.id}`,
            phase: meta.phase,
            duration_ms: branchDuration,
          });

          // Advance past all steps in this branch group
          while (stepIdx < enabledSteps.length && allBranchStepIds.has(enabledSteps[stepIdx].config.id)) {
            stepIdx++;
          }
          continue;
        }
      }

      // skipWhen evaluation
      const skipResult = this.evaluateSkipWhen(meta.skipWhen, ctx);
      if (skipResult.skip) {
        pipelineExecution.push({
          id: meta.id,
          phase: meta.phase,
          duration_ms: 0,
          skipped: true,
          reason: skipResult.reason,
        });
        stepIdx++;
        continue;
      }

      // Degradation skip: skip evaluation phase if generation was degraded
      if (meta.phase === 'evaluation' && ctx.degradedStages?.includes('llm-generation')) {
        pipelineExecution.push({
          id: meta.id,
          phase: meta.phase,
          duration_ms: 0,
          skipped: true,
          reason: 'generation_degraded',
        });
        stepIdx++;
        continue;
      }

      // Execute step with timeout protection and error boundary
      const stepStart = Date.now();
      try {
        const stepTimeout = getStepTimeout(config.id, ctx.pipelineConfig, ctx);
        if (stepTimeout > 0) {
          await withTimeout(step.execute(ctx), stepTimeout, meta.id);
        } else {
          await step.execute(ctx);
        }
      } catch (err) {
        const stepDuration = Date.now() - stepStart;
        const errorMsg = err instanceof Error ? err.message : String(err);
        const isTimeout = err instanceof TimeoutError;
        pipelineExecution.push({
          id: meta.id,
          phase: meta.phase,
          duration_ms: stepDuration,
          error: errorMsg,
          ...(isTimeout ? { timeout: true } : {}),
        });
        if (!ctx.trace.step_errors) ctx.trace.step_errors = [];
        (ctx.trace.step_errors as Array<{ step: string; error: string; phase: string; timeout?: boolean }>).push({
          step: meta.id,
          error: errorMsg,
          phase: meta.phase,
          ...(isTimeout ? { timeout: true } : {}),
        });

        // Circuit Breaker: record failure for AI steps (Workers AI errors or TimeoutError)
        if ((meta.id === 'embedding' || meta.id === 'llm-generation') && ctx.circuitBreaker) {
          ctx.circuitBreaker.recordFailure().catch(() => {});
        }

        // Timeout degradation handling
        if (isTimeout) {
          if (!ctx.degradedStages) ctx.degradedStages = [];
          ctx.degradedStages.push(meta.id);
          switch (meta.id) {
            case 'hyde':
              ctx.hydeDoc = '';
              break;
            case 'multi-query':
              ctx.expandedQueries = [];
              break;
            case 'embedding':
              ctx.embeddingFailed = true;
              ctx.queryVector = undefined;
              ctx.hydeVector = undefined;
              ctx.expandedVectors = undefined;
              break;
            case 'llm-generation':
              ctx.answer = 'Sorry, the AI response timed out. Please try again later.';
              break;
            case 'judge':
            case 'self-reflection':
              break;
          }
        } else {
          if (meta.phase === 'generation' && !ctx.answer && !ctx.earlyReturn) {
            ctx.answer = 'Sorry, the AI service encountered a temporary issue. Please try again later.';
          }
        }
        stepIdx++;
        continue;
      }
      const stepDuration = Date.now() - stepStart;

      pipelineExecution.push({
        id: meta.id,
        phase: meta.phase,
        duration_ms: stepDuration,
      });

      // earlyReturn check
      if (ctx.earlyReturn) break;

      // Phase transition cleanup: detect phase change and release previous phase's large intermediate data
      const nextStep = enabledSteps[stepIdx + 1];
      if (nextStep && nextStep.meta.phase !== meta.phase) {
        this.cleanupCompletedPhase(ctx, meta.phase);
      }

      // Fallback: if text-to-sql is disabled, revert SQL/hybrid/clarification queryType to 'complex'
      if (textToSqlDisabled && meta.id === 'tool-selection') {
        const sqlTypes = ['sql', 'hybrid', 'clarification-needed'];
        if (ctx.queryType && sqlTypes.includes(ctx.queryType)) {
          ctx.trace.text_to_sql_disabled_fallback = ctx.queryType;
          ctx.queryType = 'complex';
        }
      }

      // loopBack check
      if (ctx.loopBack) {
        const maxLoops = ctx.pipelineConfig.max_pipeline_loops;
        if (ctx.loopCount < maxLoops) {
          const loopEntry = {
            loop: ctx.loopCount + 1,
            reason: ctx.loopBack.reason,
            targetPhase: ctx.loopBack.targetPhase,
            groundedness_before: ctx.groundedness,
          };

          ctx.loopCount++;
          const targetPhase = ctx.loopBack.targetPhase;
          ctx.loopBack = undefined;

          // Clear outputs from target phase onwards
          this.clearPhaseOutputs(ctx, targetPhase);

          // Jump back to target phase
          const targetPhaseIdx = PHASE_ORDER.indexOf(targetPhase);
          const jumpIdx = enabledSteps.findIndex((s) => PHASE_ORDER.indexOf(s.meta.phase) >= targetPhaseIdx);
          if (jumpIdx >= 0) {
            stepIdx = jumpIdx;

            // Record loop history
            if (!ctx.trace.loop_history) ctx.trace.loop_history = [];
            (ctx.trace.loop_history as unknown[]).push(loopEntry);

            continue;
          }
        } else {
          // Loop limit reached: ignore loopBack
          ctx.trace.loop_limit_reached = true;
          ctx.loopBack = undefined;
        }
      }

      stepIdx++;
    }

    // Record degradation info
    if (ctx.degradedStages && ctx.degradedStages.length > 0) {
      ctx.trace.degraded_stages = ctx.degradedStages;
      ctx.trace.degraded = true;
    }

    ctx.trace.pipeline_execution = pipelineExecution;

    // Aggregate per-phase latency from pipelineExecution by step ID
    const phaseLatency = { embeddingMs: 0, retrievalMs: 0, generationMs: 0 };
    for (const entry of pipelineExecution) {
      if (entry.skipped || entry.error) continue;
      switch (entry.id) {
        case 'embedding':
          phaseLatency.embeddingMs += entry.duration_ms;
          break;
        case 'hybrid-search':
        case 'cross-encoder':
        case 'mmr':
        case 'source-assembly':
          phaseLatency.retrievalMs += entry.duration_ms;
          break;
        case 'llm-generation':
        case 'judge':
        case 'self-reflection':
          phaseLatency.generationMs += entry.duration_ms;
          break;
      }
    }
    // If all three values are 0 (cache hit or fully skipped) → null
    ctx.phaseLatency = {
      embeddingMs: phaseLatency.embeddingMs > 0 ? phaseLatency.embeddingMs : null,
      retrievalMs: phaseLatency.retrievalMs > 0 ? phaseLatency.retrievalMs : null,
      generationMs: phaseLatency.generationMs > 0 ? phaseLatency.generationMs : null,
    };

    // Post-pipeline processing (only when earlyReturn was not set by a step)
    // Steps that set earlyReturn handle their own logging and cache writes
    if (!ctx.earlyReturn) {
      await this.postPipelineProcessing(ctx);
    }

    return ctx;
  }

  // Post-pipeline processing
  private async postPipelineProcessing(ctx: PipelineContext): Promise<void> {
    const { queryService, pipelineConfig } = ctx;

    // Calculate total token count
    if (Object.keys(ctx.tokenBreakdown).length > 0) {
      ctx.trace.token_breakdown = ctx.tokenBreakdown;
    }
    const totalStageTokens = sumTokenBreakdown(ctx.tokenBreakdown as Record<string, unknown>);
    const estimatedTokens = Math.ceil(
      ((ctx.prompts['SYSTEM_PROMPT']?.length ?? 0) + (ctx.request.query.length) + (ctx.answer?.length ?? 0)) / 2
    );
    const mainGenUsage = ctx.tokenBreakdown.main_generation;
    const tokenCount = totalStageTokens > 0 ? totalStageTokens : (mainGenUsage?.total_tokens ?? estimatedTokens);

    // Memory extraction trace
    if (ctx.userId && ctx.waitUntilCtx) {
      ctx.trace.memory_extraction = { triggered: true, async: true };
    } else {
      ctx.trace.memory_extraction = { triggered: false, async: false, reason: ctx.userId ? 'no_ctx' : 'anonymous' };
    }

    // 1. logQuery
    const queryId = await queryService.logQuery({
      userId: ctx.userId ?? null,
      query: ctx.request.query,
      response: ctx.answer ?? '',
      sources: ctx.request.include_sources !== false ? (ctx.sources ?? []) : [],
      latencyMs: Date.now() - ctx.startTime,
      tokenCount,
      groundednessScore: ctx.groundedness ?? null,
      autoScore: ctx.quality ?? null,
      embeddingMs: ctx.phaseLatency?.embeddingMs ?? null,
      retrievalMs: ctx.phaseLatency?.retrievalMs ?? null,
      generationMs: ctx.phaseLatency?.generationMs ?? null,
      queryType: ctx.queryType,
      modelUsed: ctx.effectiveLlmModel,
      retrievalScore: ctx.retrievalScore ?? 0,
      selfReflectionTriggered: ctx.selfReflectionTriggered ?? 0,
      isHighConsumption: tokenCount > pipelineConfig.high_consumption_threshold,
      hydeTriggered: (ctx.hydeDoc ?? '') !== '',
      pipelineTrace: Object.keys(ctx.trace).length > 0 ? JSON.stringify(ctx.trace) : undefined,
    });

    // 2. KV cache write (error answers are not cached)
    const finalAnswer = ctx.answer ?? '';
    const isErrorAnswer =
      finalAnswer === 'Sorry, the AI response timed out. Please try again later.' ||
      finalAnswer === 'Sorry, the AI service encountered a temporary issue. Please try again later.';
    const response: AIAskResponse = {
      answer: finalAnswer,
      sources: ctx.request.include_sources !== false ? (ctx.sources ?? []) : [],
      query_id: queryId,
      suggested_questions: ctx.suggestedQuestions ?? [],
      ...(ctx.degradedStages && ctx.degradedStages.length > 0 ? {
        degraded: true,
        degraded_stages: ctx.degradedStages,
      } : {}),
    };
    if (!isErrorAnswer) await ctx.env.CACHE.put(ctx.cacheKey, JSON.stringify(response), {
      expirationTtl: ctx.cacheTtl,
    });

    // 3. flagResponse (non-streaming only)
    if (!ctx.streamingMode && ctx.groundedness !== null && ctx.groundedness !== undefined && ctx.groundedness < pipelineConfig.groundedness_flag_threshold) {
      await queryService.flagResponse(queryId, 'low_groundedness');
    }

    // waitUntil post-processing
    if (ctx.waitUntilCtx) {
      // 4. Semantic cache write
      if (pipelineConfig.semantic_cache_enabled && ctx.earlyQueryVector) {
        ctx.waitUntilCtx.waitUntil(
          queryService.storeSemanticCache(`sc:${queryService.hashQuery(ctx.request.query)}`, ctx.earlyQueryVector, ctx.cacheKey)
        );
      }

      // 5. Async Judge for streaming mode
      if (ctx.streamingMode) {
        ctx.waitUntilCtx.waitUntil((async () => {
          const { groundedness: gs, quality: ql } = await queryService.runJudge(
            ctx.request.query, ctx.context ?? '', ctx.parsedAnswer ?? '',
            { model: pipelineConfig.lightweight_model, timeoutMs: pipelineConfig.judge_timeout_ms, contextTruncate: pipelineConfig.judge_context_truncate, promptTemplate: ctx.prompts['JUDGE_PROMPT'] }
          );
          if (gs !== null || ql !== null) {
            await ctx.env.DB.prepare(
              `UPDATE ai_query_logs SET groundedness_score = ?, auto_score = ? WHERE id = ?`
            ).bind(gs, ql, queryId).run().catch(() => {});
          }
          if (gs !== null && gs < pipelineConfig.groundedness_flag_threshold) {
            await queryService.flagResponse(queryId, 'low_groundedness');
          }
        })());
      }
    }

    ctx.finalResponse = response;
  }
}
