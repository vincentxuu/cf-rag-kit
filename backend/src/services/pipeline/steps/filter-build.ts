import { PipelineStep, PipelineContext } from '../types';

export const filterBuildStep: PipelineStep = {
  id: 'filter-build',
  name: 'Filter Construction',
  description: 'Extract tag, category, date, and type filters from the query',
  phase: 'pre-retrieval',
  defaultEnabled: true,
  defaultOrder: 5,
  requires: ['queryType'],
  provides: ['vectorFilter'],
  skipWhen: [{ field: 'queryType', operator: 'in', value: ['general-knowledge', 'sql', 'hybrid', 'clarification-needed', 'multi-tool'] }],

  async execute(ctx: PipelineContext): Promise<PipelineContext> {
    const { request, trace, queryService } = ctx;
    const { query } = request;
    const vectorFilter = ctx.vectorFilter ?? {};

    const parsedQuery = ctx.parsedQuery;

    if (parsedQuery) {
      const builtFilters = await queryService.buildFiltersFromParsed(parsedQuery);
      Object.assign(vectorFilter, builtFilters);

      // Fallback: extract tag filter if LLM did not populate it
      if (!vectorFilter['tags']) {
        const tags = queryService.extractTagFilter(query);
        if (tags.length > 0) vectorFilter['tags'] = { $in: tags };
      }

      // Fallback: extract category filter
      if (!vectorFilter['category']) {
        const category = queryService.extractCategoryFilter(query);
        if (category) vectorFilter['category'] = { $eq: category };
      }

      // Date range filter
      const dateFilter = queryService.extractDateFilter(query);
      if (dateFilter.from && !vectorFilter['date_from']) {
        vectorFilter['date_from'] = { $gte: dateFilter.from };
      }
      if (dateFilter.to && !vectorFilter['date_to']) {
        vectorFilter['date_to'] = { $lte: dateFilter.to };
      }
    } else {
      // Fallback: regex-based filter extraction
      trace.query_parsing = {
        tool: null as string | null,
        query_type: ctx.queryType,
        alternatives: ['search_documents', 'search_collections', 'general_knowledge'],
        params: {},
        fallback_used: true,
      };

      const tags = queryService.extractTagFilter(query);
      const category = queryService.extractCategoryFilter(query);
      const dateFilter = queryService.extractDateFilter(query);

      if (tags.length > 0) vectorFilter['tags'] = { $in: tags };
      if (category) vectorFilter['category'] = { $eq: category };
      if (dateFilter.from) vectorFilter['date_from'] = { $gte: dateFilter.from };
      if (dateFilter.to) vectorFilter['date_to'] = { $lte: dateFilter.to };
    }

    // Filter trace
    const filterSource = trace.query_parsing ? 'llm_parsed' : 'regex_fallback';
    const matchedTexts: Record<string, string> = {};
    if (parsedQuery?.params) {
      const p = parsedQuery.params as Record<string, string | undefined>;
      if (p.category) matchedTexts.category = p.category;
      if (p.collection_name) matchedTexts.collection_name = p.collection_name;
      if (p.date_from) matchedTexts.date_from = p.date_from;
      if (p.date_to) matchedTexts.date_to = p.date_to;
    }
    trace.filter = {
      applied: vectorFilter,
      source: filterSource,
      ...(Object.keys(matchedTexts).length > 0 ? { matched_texts: matchedTexts } : {}),
    };

    // Context supplement: use conversation history to fill missing location/category context
    const recentHistory = ctx.recentHistory;
    let historySupplementedFilter = false;
    const hasExplicitFilter = !!(vectorFilter['category'] || vectorFilter['tags']);
    if (!hasExplicitFilter && recentHistory.length > 0 && queryService.isContextDependentQuery(query)) {
      const historyText = recentHistory.map((m) => m.content).join(' ');
      const historyCategory = queryService.extractCategoryFilter(historyText);
      const historyTags = queryService.extractTagFilter(historyText);

      if (historyCategory) {
        vectorFilter['category'] = { $eq: historyCategory };
        historySupplementedFilter = true;
      } else if (historyTags.length > 0) {
        vectorFilter['tags'] = { $in: historyTags };
        historySupplementedFilter = true;
      }
    }

    if (trace.filter) {
      const filterTrace = trace.filter as Record<string, unknown>;
      filterTrace.history_supplemented = historySupplementedFilter;
      if (historySupplementedFilter) {
        const historyText = recentHistory.map((m) => m.content).join(' ');
        const existingMatchedTexts = (filterTrace.matched_texts as Record<string, string> | undefined) ?? {};
        filterTrace.matched_texts = { ...existingMatchedTexts, from_history: historyText.slice(0, 100) };
      }
    }

    ctx.vectorFilter = vectorFilter;
    return ctx;
  },
};
