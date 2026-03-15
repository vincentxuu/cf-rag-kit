import { PipelineStep, PipelineContext } from '../types';

export const hydeStep: PipelineStep = {
  id: 'hyde',
  name: 'HyDE Hypothetical Document Generation',
  description: 'Generate a hypothetical ideal answer document to improve semantic search recall',
  phase: 'pre-retrieval',
  defaultEnabled: true,
  defaultOrder: 3,
  requires: ['queryType'],
  provides: ['hydeDoc'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'hybrid', 'clarification-needed', 'multi-tool'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    // Skip: simple query, agentic mode, or hydeDoc already generated (e.g. by similar-document search)
    if (ctx.queryType === 'simple' || ctx.pipelineConfig.rag_strategy === 'agentic' || (ctx.hydeDoc && ctx.hydeDoc !== '')) {
      return ctx;
    }

    const { request, pipelineConfig, prompts, gatewayOptions, tokenBreakdown, trace } = ctx;
    const llmModel = pipelineConfig.llm_model;

    const hydeResult = await ctx.queryService.generateHyDE(request.query, llmModel, gatewayOptions, prompts['HYDE_PROMPT']);

    ctx.hydeDoc = hydeResult.doc;
    if (hydeResult.usage) {
      tokenBreakdown.hyde = { ...hydeResult.usage, model: llmModel };
    }
    if (ctx.hydeDoc) trace.hyde = { document: ctx.hydeDoc.slice(0, 300) };

    return ctx;
  },
};
