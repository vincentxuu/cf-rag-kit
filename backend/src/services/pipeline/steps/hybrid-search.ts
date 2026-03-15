import { PipelineStep, PipelineContext, SearchResult, AgenticStepTrace, StageTokenUsage } from '../types';

export const hybridSearchStep: PipelineStep = {
  id: 'hybrid-search',
  name: 'Vector + BM25 Hybrid Search',
  description: 'Run Vectorize + BM25 searches in parallel, merge with RRF, including Agentic mode branch',
  phase: 'retrieval',
  defaultEnabled: true,
  defaultOrder: 7,
  requires: ['queryVector'],
  provides: ['candidateMatches', 'documents', 'retrievalScore'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'hybrid', 'clarification-needed'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { env, request, pipelineConfig, trace, queryService } = ctx;
    const { query } = request;
    const vectorFilter = ctx.vectorFilter ?? {};

    // Embedding degradation: use BM25 only (vector unavailable)
    if (ctx.embeddingFailed) {
      const qs = queryService;
      const hasFilter = Object.keys(vectorFilter).length > 0;
      const minScore = hasFilter ? pipelineConfig.min_rrf_score_filtered : pipelineConfig.min_rrf_score;
      const bm25Matches = await qs.searchBM25(query, pipelineConfig.bm25_top_k);
      const candidateMatches = bm25Matches.filter((m) => m.score >= minScore);
      const retrievalScore = bm25Matches.length > 0 ? Math.max(...bm25Matches.map((m) => m.score)) : 0;

      trace.retrieval = {
        paths: ['bm25_only'],
        degraded: true,
        degraded_reason: 'embedding_timeout',
        bm25_count: bm25Matches.length,
        candidates_after_filter: candidateMatches.length,
      };

      const documents = await qs.getDocuments(candidateMatches.map((m) => m.id));
      ctx.candidateMatches = candidateMatches;
      ctx.documents = documents;
      ctx.retrievalScore = retrievalScore;
      return ctx;
    }

    // Multi-Tool branch: execute plan + synthesize
    if (ctx.queryType === 'multi-tool' && ctx.multiToolPlan) {
      const qs = queryService;
      const multiToolStart = Date.now();
      const plan = ctx.multiToolPlan;

      // Convert MultiToolPlan to ExecutionPlan format
      const execPlan = {
        steps: plan.steps.map((s, i) => ({
          id: i + 1,
          query: s.query || query,
          tool: s.tool,
          filters: s.params || {},
          depends_on: plan.execution_mode === 'sequential' && i > 0 ? [i] : [],
        })),
        execution_mode: plan.execution_mode,
      };

      try {
        const { results: stepResults } = await qs.executePlan(execPlan, pipelineConfig, ctx.gatewayOptions);
        const { context: synthesizedContext, sources, usage: synthUsage } = await qs.synthesize(
          query, stepResults, pipelineConfig,
          ctx.prompts['SYNTHESIS_PROMPT'], ctx.gatewayOptions,
        );

        if (synthUsage) {
          ctx.tokenBreakdown.synthesis = { ...synthUsage, model: pipelineConfig.llm_model };
        }

        ctx.context = synthesizedContext;
        ctx.sources = sources;
        ctx.skipPostRetrieval = true;
        ctx.candidateMatches = [];
        ctx.documents = new Map();
        ctx.retrievalScore = sources.length > 0 ? Math.max(...sources.map((s) => s.score ?? 0)) : 0;

        trace.multi_tool = {
          steps: stepResults.map((r) => ({
            stepId: r.stepId, query: r.query, tool: r.tool,
            result_count: r.candidates.length + (r.sqlContext ? 1 : 0),
            duration_ms: r.durationMs, error: r.error,
          })),
          execution_mode: plan.execution_mode,
          total_duration_ms: Date.now() - multiToolStart,
          sources_count: sources.length,
        };

        trace.generation = {
          context_doc_count: sources.length,
          personalized: !!ctx.userId,
          regen_triggered: false,
          ability_level: ctx.expertiseLevel,
          strategy: 'multi-tool',
        };

        return ctx;
      } catch (err) {
        // multi-tool execution failed — fall back to BM25
        trace.multi_tool = {
          fallback: true,
          error: err instanceof Error ? err.message : String(err),
          total_duration_ms: Date.now() - multiToolStart,
        };
        const bm25Matches = await qs.searchBM25(query, pipelineConfig.bm25_top_k);
        const documents = await qs.getDocuments(bm25Matches.map((m) => m.id));
        ctx.candidateMatches = bm25Matches;
        ctx.documents = documents;
        ctx.retrievalScore = bm25Matches.length > 0 ? Math.max(...bm25Matches.map((m) => m.score)) : 0;
        if (!ctx.degradedStages) ctx.degradedStages = [];
        ctx.degradedStages.push('multi-tool-fallback');
        return ctx;
      }
    }

    const queryVector = ctx.queryVector!;
    const hydeVector = ctx.hydeVector ?? null;
    const expandedVectors = ctx.expandedVectors ?? [];

    const qs = queryService;

    const MERGE_TOP_K = pipelineConfig.merge_top_k;
    const hasFilter = Object.keys(vectorFilter).length > 0;
    const minScore = hasFilter ? pipelineConfig.min_rrf_score_filtered : pipelineConfig.min_rrf_score;

    let candidateMatches: SearchResult[];
    let retrievalScore = 0;

    // Determine effective strategy
    const effectiveStrategy = pipelineConfig.rag_strategy === 'auto'
      ? (ctx.strategyHint ?? 'baseline')
      : pipelineConfig.rag_strategy;

    // Plan-and-Execute branch (reset skipPostRetrieval to prevent loopBack residue)
    ctx.skipPostRetrieval = false;
    let planExecuteFallbackToAgentic = false;
    if (effectiveStrategy === 'plan-execute' && ctx.queryType === 'complex') {
      const planExecuteStart = Date.now();
      const collectionNames: string[] = [];
      const categoryNames: string[] = [];

      const { plan, failureReason, usage: planUsage } = await qs.planQuery(
        query, pipelineConfig, collectionNames, categoryNames,
        ctx.prompts['PLANNING_PROMPT'], ctx.gatewayOptions,
      );
      const planningDurationMs = Date.now() - planExecuteStart;

      if (planUsage) {
        ctx.tokenBreakdown.planning = { ...planUsage, model: pipelineConfig.llm_model };
      }

      if (!plan) {
        // Planning failed — fallback to agentic
        trace.plan_execute = {
          strategy: 'plan-execute',
          planning_duration_ms: planningDurationMs,
          plan_fallback: { reason: failureReason ?? 'planning_failed', target: 'agentic' },
          total_duration_ms: Date.now() - planExecuteStart,
        };
        planExecuteFallbackToAgentic = true;
      } else if (
        pipelineConfig.rag_strategy === 'auto' &&
        plan.steps.length < pipelineConfig.plan_execute_min_entities
      ) {
        // Auto mode: too few sub-tasks — downgrade to agentic
        trace.plan_execute = {
          strategy: 'plan-execute',
          planning_duration_ms: planningDurationMs,
          plan,
          plan_fallback: { reason: 'too_few_steps', step_count: plan.steps.length, min_required: pipelineConfig.plan_execute_min_entities, target: 'agentic' },
          total_duration_ms: Date.now() - planExecuteStart,
        };
        planExecuteFallbackToAgentic = true;
      } else {
        // Execute the plan normally
        try {
          const executionStart = Date.now();
          const { results: stepResults, adaptiveReplan, adaptiveReplanInfo } = await qs.executePlan(
            plan, pipelineConfig, ctx.gatewayOptions,
          );
          const executionDurationMs = Date.now() - executionStart;

          const synthesisStart = Date.now();
          const { context: synthesizedContext, sources, usage: synthUsage } = await qs.synthesize(
            query, stepResults, pipelineConfig,
            ctx.prompts['SYNTHESIS_PROMPT'], ctx.gatewayOptions,
          );
          const synthesisDurationMs = Date.now() - synthesisStart;

          if (synthUsage) {
            ctx.tokenBreakdown.synthesis = { ...synthUsage, model: pipelineConfig.llm_model };
          }

          ctx.context = synthesizedContext;
          ctx.sources = sources;
          ctx.skipPostRetrieval = true;
          ctx.candidateMatches = [];
          ctx.documents = new Map();
          ctx.retrievalScore = sources.length > 0 ? Math.max(...sources.map((s) => s.score ?? 0)) : 0;

          trace.plan_execute = {
            strategy: 'plan-execute',
            planning_duration_ms: planningDurationMs,
            plan,
            steps: stepResults.map((r) => ({
              stepId: r.stepId, query: r.query, tool: r.tool,
              result_count: r.candidates.length + (r.sqlContext ? 1 : 0),
              duration_ms: r.durationMs, error: r.error,
            })),
            execution_duration_ms: executionDurationMs,
            synthesis_duration_ms: synthesisDurationMs,
            total_duration_ms: Date.now() - planExecuteStart,
            sources_count: sources.length,
            adaptive_replan: adaptiveReplan,
            ...(adaptiveReplanInfo ? { adaptive_replan_info: adaptiveReplanInfo } : {}),
          };

          // Provide generation trace when plan-and-execute succeeds (source-assembly is skipped)
          trace.generation = {
            context_doc_count: sources.length,
            personalized: !!ctx.userId,
            regen_triggered: false,
            ability_level: ctx.expertiseLevel,
            strategy: 'plan-execute',
          };

          return ctx;
        } catch (err) {
          // executePlan or synthesize threw — fallback to agentic
          trace.plan_execute = {
            strategy: 'plan-execute',
            planning_duration_ms: planningDurationMs,
            plan,
            plan_fallback: {
              reason: 'execution_error',
              error: err instanceof Error ? err.message : String(err),
              target: 'agentic',
            },
            total_duration_ms: Date.now() - planExecuteStart,
          };
          planExecuteFallbackToAgentic = true;
        }
      }
    }

    if ((effectiveStrategy === 'agentic' || planExecuteFallbackToAgentic) && ctx.queryType === 'complex') {
      // Agentic Multi-Step RAG (also serves as Plan-and-Execute fallback)
      const agenticSteps: AgenticStepTrace[] = [];
      const agenticDecisionUsages: Array<StageTokenUsage & { step: number }> = [];
      const { candidates: agenticCandidates, terminationReason: agenticTermReason } = await qs.agenticRetrieve(
        query, vectorFilter, pipelineConfig, agenticSteps, ctx.prompts['AGENTIC_DECISION_PROMPT'], agenticDecisionUsages
      );
      candidateMatches = agenticCandidates;
      if (agenticDecisionUsages.length > 0) {
        ctx.tokenBreakdown.agentic_decisions = agenticDecisionUsages;
      }
      retrievalScore = candidateMatches.length > 0 ? Math.max(...candidateMatches.map((m) => m.score)) : 0;
      trace.agentic = {
        steps: agenticSteps,
        total_paths: agenticSteps.length + 1,
        final_doc_count: candidateMatches.length,
        termination_reason: agenticTermReason,
      };
    } else {
      // Baseline: Vector + BM25 + RRF
      const hydeFilter: Record<string, unknown> = Object.keys(vectorFilter).length > 0 ? { ...vectorFilter } : {};
      const expandedFilter = Object.keys(vectorFilter).length > 0 ? vectorFilter : undefined;

      const retrievalMethod = ctx.retrievalMethod ?? 'hybrid';
      const skipVector = retrievalMethod === 'bm25';
      const skipBM25 = retrievalMethod === 'vector';

      const allSearchPromises: Promise<{ matches: SearchResult[] } | SearchResult[]>[] = [
        !skipVector
          ? env.VECTORIZE.query(queryVector, {
              topK: MERGE_TOP_K,
              returnMetadata: 'all',
              filter: Object.keys(vectorFilter).length > 0 ? vectorFilter : undefined,
            })
          : Promise.resolve({ matches: [] as SearchResult[] }),
        !skipVector && hydeVector
          ? env.VECTORIZE.query(hydeVector, {
              topK: MERGE_TOP_K,
              returnMetadata: 'all',
              filter: Object.keys(hydeFilter).length > 0 ? hydeFilter : undefined,
            })
          : Promise.resolve({ matches: [] as SearchResult[] }),
        !skipBM25
          ? qs.searchBM25(query, pipelineConfig.bm25_top_k)
          : Promise.resolve([] as SearchResult[]),
        ...(!skipVector
          ? expandedVectors.map((vec) =>
              env.VECTORIZE.query(vec, {
                topK: MERGE_TOP_K,
                returnMetadata: 'all',
                filter: expandedFilter,
              })
            )
          : []),
      ];

      const allResults = await Promise.all(allSearchPromises);
      const queryVecResult = allResults[0] as { matches: SearchResult[] };
      const hydeVecResult = allResults[1] as { matches: SearchResult[] };
      const bm25Matches = allResults[2] as SearchResult[];
      const expandedVecResults = (!skipVector
        ? (allResults.slice(3) as { matches: SearchResult[] }[])
            .map((r) => r.matches.map((m) => ({ id: m.id, score: m.score, metadata: m.metadata })))
        : []);

      const queryMatches: SearchResult[] = queryVecResult.matches.map((m) => ({ id: m.id, score: m.score, metadata: m.metadata }));
      const rawHydeMatches: SearchResult[] = hydeVector && !skipVector
        ? hydeVecResult.matches.map((m) => ({ id: m.id, score: m.score, metadata: m.metadata }))
        : [];

      const hydeMatches = rawHydeMatches;

      const mergedMatches = qs.mergeResults([queryMatches, hydeMatches, bm25Matches, ...expandedVecResults], MERGE_TOP_K);
      candidateMatches = mergedMatches.filter((m) => m.score >= minScore);
      retrievalScore = mergedMatches.length > 0 ? Math.max(...mergedMatches.map((m) => m.score)) : 0;

      // Retrieval trace
      const tracePaths = ['query_vec'];
      if (hydeVector) tracePaths.push('hyde_vec');
      tracePaths.push('bm25');
      expandedVectors.forEach((_, i) => tracePaths.push(`expanded_${i}`));

      type PathDoc = { id: string; score: number; name?: string };
      const toPathDocs = (results: SearchResult[], limit = 20): PathDoc[] =>
        results.slice(0, limit).map((m) => ({
          id: m.id,
          score: Math.round(m.score * 1000) / 1000,
          name: (m.metadata?.name as string | undefined) ?? (m.metadata?.title as string | undefined),
        }));
      const pathCounts: Record<string, number> = { query_vec: queryMatches.length };
      const pathResults: Record<string, PathDoc[]> = { query_vec: toPathDocs(queryMatches) };
      if (hydeVector) {
        pathCounts['hyde_vec'] = hydeMatches.length;
        pathResults['hyde_vec'] = toPathDocs(hydeMatches);
      }
      pathCounts['bm25'] = bm25Matches.length;
      pathResults['bm25'] = toPathDocs(bm25Matches);
      expandedVectors.forEach((_, i) => {
        const results = expandedVecResults[i] ?? [];
        pathCounts[`expanded_${i}`] = results.length;
        pathResults[`expanded_${i}`] = toPathDocs(results);
      });

      const bm25FtsQuery = query.replace(/["\x00-\x1f()*^[\]]/g, ' ').trim() || null;
      trace.retrieval = {
        retrieval_method: retrievalMethod,
        paths: tracePaths,
        path_counts: pathCounts,
        path_results: pathResults,
        bm25_fts_query: bm25FtsQuery,
        candidates_before_filter: mergedMatches.length,
        candidates_after_filter: candidateMatches.length,
        reranker_used: false,
        rrf: {
          paths_count: tracePaths.length,
          merged_count: mergedMatches.length,
          min_score_threshold: minScore,
          after_threshold_count: candidateMatches.length,
        },
      };
    }

    // Fetch full documents
    const documents = await qs.getDocuments(candidateMatches.map((m) => m.id));

    ctx.candidateMatches = candidateMatches;
    ctx.documents = documents;
    ctx.retrievalScore = retrievalScore;

    // Tool Fallback: medium confidence + empty results — switch to alternative tool and re-execute
    if (ctx.fallbackEnabled && candidateMatches.length === 0 && ctx.alternativeTool) {
      const fromTool = ctx.parsedQuery?.tool;
      const toTool = ctx.alternativeTool;

      if (ctx.parsedQuery) {
        ctx.parsedQuery.tool = toTool as typeof ctx.parsedQuery.tool;
      }
      if (toTool === 'general_knowledge') {
        ctx.queryType = 'general-knowledge';
        ctx.effectiveLlmModel = ctx.pipelineConfig.lightweight_model;
      } else if (toTool === 'search_sql') {
        ctx.queryType = 'sql';
        ctx.effectiveLlmModel = ctx.pipelineConfig.lightweight_model;
      } else if (toTool === 'hybrid') {
        ctx.queryType = 'hybrid';
      } else {
        ctx.queryType = ctx.parsedQuery?.query_type ?? 'complex';
      }

      ctx.fallbackEnabled = false;
      ctx.vectorFilter = {};
      ctx.loopBack = { targetPhase: 'pre-retrieval', reason: 'tool_fallback' };

      const toolSelectionTrace = (ctx.trace.tool_selection ?? {}) as Record<string, unknown>;
      toolSelectionTrace.fallback = {
        triggered: true,
        from_tool: fromTool,
        to_tool: toTool,
        reason: 'empty_results',
      };
      ctx.trace.tool_selection = toolSelectionTrace;
    }

    return ctx;
  },
};
