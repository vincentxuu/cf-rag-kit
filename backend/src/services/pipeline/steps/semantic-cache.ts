import { PipelineStep, PipelineContext } from '../types';

export const semanticCacheStep: PipelineStep = {
  id: 'semantic-cache',
  name: 'Semantic Cache Check',
  description: 'Match similar queries in vector space and return cached response on hit',
  phase: 'pre-retrieval',
  defaultEnabled: true,
  defaultOrder: 0,
  requires: [],
  provides: ['earlyReturn'],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { pipelineConfig, earlyQueryVector, queryService, isAnonymousNoHistory } = ctx;

    if (!pipelineConfig.semantic_cache_enabled || !earlyQueryVector || !isAnonymousNoHistory) {
      return ctx;
    }

    const semanticCached = await queryService.checkSemanticCache(earlyQueryVector, pipelineConfig.semantic_cache_threshold);

    if (semanticCached) {
      // Log cache hit
      queryService.logQuery({
        userId: null,
        query: ctx.request.query,
        response: '',
        sources: [],
        latencyMs: Date.now() - ctx.startTime,
        tokenCount: 0,
        cacheHit: true,
        pipelineTrace: JSON.stringify({ cache: { type: 'semantic' } }),
      }).catch(() => {});

      ctx.earlyReturn = semanticCached;
    }

    return ctx;
  },
};
