import { PipelineStep, PipelineContext } from '../types';
import toolRegistry from '../../tool-registry';

export const toolSelectionStep: PipelineStep = {
  id: 'tool-selection',
  name: 'Tool Calling (LLM A)',
  description: 'Parse query intent, classify queryType, and extract search parameters',
  phase: 'pre-retrieval',
  defaultEnabled: true,
  defaultOrder: 1,
  requires: [],
  provides: ['queryType', 'parsedQuery', 'effectiveLlmModel', 'sqlTemplate', 'sqlParams', 'clarificationType', 'toolConfidence', 'fallbackEnabled', 'alternativeTool', 'retrievalMethod'],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { env, request, pipelineConfig, prompts, gatewayOptions, tokenBreakdown, trace } = ctx;
    const { query } = request;
    const llmModel = pipelineConfig.llm_model;

    // Stage 1: pre-load collections/categories from DB
    const [collectionsResult, categoriesResult] = await Promise.all([
      env.DB.prepare('SELECT id, name FROM collections WHERE name IS NOT NULL').all<{ id: string; name: string }>().catch(() => ({ results: [] as { id: string; name: string }[] })),
      env.DB.prepare('SELECT DISTINCT category FROM documents WHERE category IS NOT NULL').all<{ category: string }>().catch(() => ({ results: [] as { category: string }[] })),
    ]);
    const collectionNames = collectionsResult.results.map((c) => c.name);
    const categoryNames = categoriesResult.results.map((c) => c.category);
    const regionNames: string[] = [];

    // Stage 2: Tool Calling (parseQueryWithLLM)
    // Inject tool descriptions dynamically into the prompt
    const toolSelectionPrompt = (prompts['TOOL_SELECTION_PROMPT'] || '').replace('{tools}', toolRegistry.generatePromptBlock());
    const { result: parsedQuery, usage: toolSelectionUsage } = await ctx.queryService.parseQueryWithLLM(query, llmModel, collectionNames, categoryNames, regionNames, gatewayOptions, toolSelectionPrompt);

    ctx.parsedQuery = parsedQuery;
    if (toolSelectionUsage) {
      tokenBreakdown.tool_selection = { ...toolSelectionUsage, model: llmModel };
    }

    // Trace
    if (parsedQuery) {
      trace.query_parsing = {
        tool: parsedQuery.tool,
        query_type: parsedQuery.query_type ?? 'complex',
        confidence: parsedQuery.confidence ?? 1.0,
        params: (parsedQuery.params ?? {}) as Record<string, unknown>,
        fallback_used: false,
        confidence_fallback: false,
      };
      trace.tool_selection = {
        selected_tool: parsedQuery.tool,
        confidence: parsedQuery.confidence ?? 1.0,
        ...(parsedQuery.alternative ? { alternative: parsedQuery.alternative } : {}),
        fallback: { triggered: false },
      };
    }

    // Determine queryType
    if (parsedQuery?.tool === 'general_knowledge') {
      ctx.queryType = 'general-knowledge';
      ctx.effectiveLlmModel = pipelineConfig.lightweight_model;
    } else if (parsedQuery?.tool === 'search_sql') {
      ctx.queryType = parsedQuery.query_type ?? 'sql';
      ctx.sqlTemplate = parsedQuery.template;
      ctx.sqlParams = parsedQuery.params as Record<string, unknown>;
      ctx.clarificationType = parsedQuery.clarification_type;
      ctx.effectiveLlmModel = pipelineConfig.lightweight_model;
    } else if (parsedQuery?.tool === 'hybrid') {
      ctx.queryType = 'hybrid';
      ctx.sqlParams = parsedQuery.params as Record<string, unknown>;
      ctx.effectiveLlmModel = llmModel;
    } else if (parsedQuery?.tool === 'multi_tool') {
      const mt = parsedQuery.multi_tool;
      const validToolNames = toolRegistry.getValidToolNames().filter((t) => t !== 'multi_tool' && t !== 'general_knowledge');
      if (mt?.steps && Array.isArray(mt.steps) && mt.steps.length > 0) {
        const validSteps = mt.steps
          .slice(0, 3)
          .filter((s) => s.tool && validToolNames.includes(s.tool));
        if (validSteps.length > 0) {
          ctx.queryType = 'multi-tool';
          ctx.multiToolPlan = {
            steps: validSteps.map((s) => ({
              tool: s.tool,
              purpose: s.purpose || '',
              query: s.query || query,
              params: s.params,
            })),
            execution_mode: mt.execution_mode === 'sequential' ? 'sequential' : 'parallel',
          };
          ctx.effectiveLlmModel = llmModel;
        } else {
          // No valid steps — fallback to complex
          ctx.queryType = 'complex';
          ctx.effectiveLlmModel = llmModel;
        }
      } else {
        // No steps — fallback to complex
        ctx.queryType = 'complex';
        ctx.effectiveLlmModel = llmModel;
      }
    } else {
      ctx.queryType = parsedQuery?.query_type ?? 'complex';
      ctx.effectiveLlmModel = ctx.queryType === 'simple' ? pipelineConfig.simple_model : llmModel;
    }

    // Set confidence score on PipelineContext
    const confidence = parsedQuery?.confidence ?? 1.0;
    ctx.toolConfidence = confidence;
    ctx.alternativeTool = parsedQuery?.alternative;

    // Auto mode: parse strategy_hint (extra LLM JSON field not in ParsedQuery type)
    if (pipelineConfig.rag_strategy === 'auto' && parsedQuery) {
      const VALID_HINTS = ['baseline', 'agentic', 'plan-execute'] as const;
      const raw = parsedQuery as unknown as Record<string, unknown>;
      const rawHint = raw['strategy_hint'];
      if (typeof rawHint === 'string' && (VALID_HINTS as readonly string[]).includes(rawHint)) {
        ctx.strategyHint = rawHint;
      }
    }

    // Set retrievalMethod
    if (parsedQuery?.retrieval_method) {
      const VALID_METHODS = ['vector', 'bm25', 'hybrid'] as const;
      if ((VALID_METHODS as readonly string[]).includes(parsedQuery.retrieval_method)) {
        ctx.retrievalMethod = parsedQuery.retrieval_method;
      }
    }

    // Confidence three-tier logic
    // Hard threshold: tool_confidence_threshold (default 0.7) — below this, fallback to general_knowledge
    // Soft threshold: fixed 0.8 — between hard and 0.8, enable empty-result fallback
    if (ctx.queryType !== 'general-knowledge') {
      const hardThreshold = pipelineConfig.tool_confidence_threshold;
      if (confidence < hardThreshold) {
        const originalTool = parsedQuery?.tool;
        ctx.queryType = 'general-knowledge';
        ctx.effectiveLlmModel = pipelineConfig.lightweight_model;
        if (ctx.parsedQuery) ctx.parsedQuery.tool = 'general_knowledge';
        const traceObj = trace.query_parsing as Record<string, unknown> | undefined;
        if (traceObj) {
          traceObj.confidence_fallback = true;
          traceObj.original_tool = originalTool;
        }
      } else if (confidence < 0.8) {
        ctx.fallbackEnabled = true;
      }
    }

    return ctx;
  },
};
