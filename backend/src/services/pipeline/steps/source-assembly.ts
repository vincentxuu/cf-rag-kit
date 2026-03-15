import { AISource, AIDocumentMetadata } from '../../../types';
import { PipelineStep, PipelineContext } from '../types';

export const sourceAssemblyStep: PipelineStep = {
  id: 'source-assembly',
  name: 'Source Assembly',
  description: 'Apply popularity-based weighting, assemble sources list and context text',
  phase: 'post-retrieval',
  defaultEnabled: true,
  defaultOrder: 10,
  requires: ['rerankedMatches', 'documents'],
  provides: ['sources', 'context'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'hybrid', 'clarification-needed', 'multi-tool'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    // Plan-and-Execute has completed synthesis — skip post-retrieval
    if (ctx.skipPostRetrieval) {
      return ctx;
    }

    const { pipelineConfig, trace, queryService } = ctx;
    const rerankedMatches = ctx.rerankedMatches ?? [];
    const documents = ctx.documents ?? new Map();

    // Build popularity map from document metadata (generic popularity_score field)
    const popularityMap = new Map<string, number>();
    for (const [, doc] of documents) {
      if (doc.metadata) {
        try {
          const meta = JSON.parse(doc.metadata) as AIDocumentMetadata;
          if (typeof meta.popularity_score === 'number') {
            popularityMap.set(doc.source_id, meta.popularity_score);
          }
        } catch {
          // ignore invalid JSON
        }
      }
    }

    ctx.popularityMap = popularityMap;

    const maxPopularity = popularityMap.size > 0 ? Math.max(...popularityMap.values()) : 1;
    const safeMax = Math.max(maxPopularity, 1);

    // Popularity-weighted reranking
    const finalReranked = rerankedMatches
      .map((match) => {
        const doc = documents.get(match.id);
        if (!doc) return { ...match, finalScore: match.score };
        const popularity = popularityMap.get(doc.source_id) ?? 0;
        const normalizedPop = popularity / safeMax;
        return { ...match, finalScore: match.score * pipelineConfig.reranker_weight + normalizedPop * pipelineConfig.popularity_weight };
      })
      .sort((a, b) => b.finalScore - a.finalScore);

    ctx.rerankedMatches = finalReranked;

    // Update mmr_selection trace with final selected list
    if (trace.mmr_selection) {
      (trace.mmr_selection as Record<string, unknown>).top_selected = finalReranked.map((m) => {
        const doc = documents.get(m.id);
        const popularity = doc?.source_id ? (popularityMap.get(doc.source_id) ?? 0) : 0;
        const normalizedPop = safeMax > 0 ? popularity / safeMax : 0;
        return {
          title: doc ? queryService.extractTitle(doc) : m.id,
          relevance_score: Math.round(m.score * 1000) / 1000,
          popularity_score: Math.round(normalizedPop * 1000) / 1000,
          final_score: Math.round(m.finalScore * 1000) / 1000,
        };
      });
    }

    // Assemble sources
    const sources: AISource[] = finalReranked
      .map((match) => {
        const doc = documents.get(match.id);
        if (!doc) return null;
        return {
          id: doc.source_id,
          type: doc.type,
          title: queryService.extractTitle(doc),
          excerpt: queryService.buildExcerpt(doc),
          url: queryService.buildUrl(doc),
          score: match.finalScore,
        } as AISource;
      })
      .filter((s): s is AISource => s !== null);

    ctx.sources = sources;

    // Assemble context text
    const orderedDocs = finalReranked
      .map((m) => documents.get(m.id))
      .filter((d): d is import('../../../types').AIDocument => d !== undefined);

    const docsText = orderedDocs.length > 0
      ? orderedDocs.map((d) => {
          const popularity = popularityMap.get(d.source_id) ?? 0;
          let text = d.text;
          const meta = d.metadata ? (JSON.parse(d.metadata) as AIDocumentMetadata) : {} as AIDocumentMetadata;
          // Append metadata-derived context hints
          if (meta.category) {
            text += `\nCategory: ${meta.category}`;
          }
          if (popularity > 0) {
            text += `\nPopularity score: ${popularity}`;
          }
          return text;
        }).join('\n\n---\n\n')
      : 'No relevant documents found.';

    ctx.context = docsText;

    // Generation trace
    const isPersonalized = !!(ctx.memorySummary || ctx.activityContext);
    trace.generation = {
      context_doc_count: orderedDocs.length,
      personalized: !!ctx.userId,
      regen_triggered: false,
      ability_level: ctx.expertiseLevel,
      memory_summary_length: ctx.memorySummary ? ctx.memorySummary.length : 0,
      context_doc_titles: orderedDocs.slice(0, 10).map((d) => queryService.extractTitle(d)),
      prompt_template: isPersonalized ? 'personalized' : 'default',
      memory_summary_preview: ctx.memorySummary ? ctx.memorySummary.slice(0, 200) : null,
    };

    return ctx;
  },
};
