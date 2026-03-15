import { PipelineStep, PipelineContext } from '../types';

export const mmrStep: PipelineStep = {
  id: 'mmr',
  name: 'MMR Diversity Selection',
  description: 'Select top-N candidates from reranked results balancing relevance and diversity',
  phase: 'post-retrieval',
  defaultEnabled: true,
  defaultOrder: 9,
  requires: ['scoredCandidates', 'documents'],
  provides: ['rerankedMatches'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'hybrid', 'clarification-needed', 'multi-tool'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    // Plan-and-Execute has completed synthesis — skip post-retrieval
    if (ctx.skipPostRetrieval) {
      ctx.rerankedMatches = (ctx.scoredCandidates ?? []).map((m) => ({ ...m, finalScore: m.score }));
      ctx.trace.mmr_selection = { skipped_reason: 'skipPostRetrieval' };
      return ctx;
    }

    const { pipelineConfig, trace } = ctx;
    const scoredCandidates = ctx.scoredCandidates ?? [];
    const documents = ctx.documents ?? new Map();
    const effectiveLimit = pipelineConfig.max_results;

    const mmrSelected = ctx.queryService.applyMMR(scoredCandidates, documents, pipelineConfig.mmr_lambda, effectiveLimit);

    trace.mmr_selection = {
      lambda: pipelineConfig.mmr_lambda,
      input_count: scoredCandidates.length,
      selected_count: mmrSelected.length,
      popularity_weight: pipelineConfig.popularity_weight,
    };

    // rerankedMatches holds MMR-selected candidates (source-assembly will apply popularity weighting)
    ctx.rerankedMatches = mmrSelected.map((m) => ({ ...m, finalScore: m.score }));

    return ctx;
  },
};
