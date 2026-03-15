// RAG Tool Registry: centrally manages tool metadata and supports dynamic prompt generation

export interface ToolParameter {
  name: string;
  description: string;
  required: boolean;
  enum?: string[];
}

export interface RAGToolDefinition {
  name: string;
  displayName: string;
  description: string;
  triggerSignals: string[];
  parameters: ToolParameter[];
  queryType: string;
  llmModel: 'main' | 'lightweight';
}

class ToolRegistry {
  private tools = new Map<string, RAGToolDefinition>();

  register(tool: RAGToolDefinition): void {
    this.tools.set(tool.name, tool);
  }

  get(name: string): RAGToolDefinition | undefined {
    return this.tools.get(name);
  }

  getAll(): RAGToolDefinition[] {
    return [...this.tools.values()];
  }

  getValidToolNames(): string[] {
    return [...this.tools.keys()];
  }

  /**
   * Generate the tool description block for injection into TOOL_SELECTION_PROMPT.
   * Produces only the tool list descriptions — no rule logic or template variables.
   */
  generatePromptBlock(): string {
    const tools = this.getAll();
    return tools.map((t) => {
      const params = t.parameters.map((p) => {
        const enumStr = p.enum ? ` (must be one of: ${p.enum.join('/')})` : '';
        return `${p.name}${enumStr}`;
      });
      const paramsStr = params.length > 0 ? `\n  Parameters: ${params.join(', ')}` : '';
      const signalsStr = t.triggerSignals.length > 0
        ? `\n  Trigger signals: "${t.triggerSignals.join('", "')}"`
        : '';
      return `- ${t.name}: ${t.description}${paramsStr}${signalsStr}`;
    }).join('\n');
  }
}

// Create global registry and register 6 generic tools
const registry = new ToolRegistry();

registry.register({
  name: 'search_documents',
  displayName: 'Document Semantic Search',
  description: 'Search knowledge base documents by semantic similarity (suitable for descriptive or open-ended questions)',
  triggerSignals: [],
  parameters: [
    { name: 'category', description: 'Document category', required: false },
    { name: 'tags', description: 'Comma-separated tags', required: false },
    { name: 'date_from', description: 'Start date (YYYY-MM-DD)', required: false },
    { name: 'date_to', description: 'End date (YYYY-MM-DD)', required: false },
  ],
  queryType: 'simple',
  llmModel: 'main',
});

registry.register({
  name: 'search_collections',
  displayName: 'Collection Search',
  description: 'Search collection or category information (metadata, descriptions, counts)',
  triggerSignals: [],
  parameters: [
    { name: 'collection_name', description: 'Collection name', required: false },
    { name: 'category', description: 'Category name', required: false },
  ],
  queryType: 'simple',
  llmModel: 'main',
});

registry.register({
  name: 'search_media',
  displayName: 'Media Search',
  description: 'Search for multimedia content (videos, images, recordings) associated with documents',
  triggerSignals: [],
  parameters: [
    { name: 'category', description: 'Document category', required: false },
    { name: 'media_type', description: 'Media type', required: false, enum: ['video', 'image', 'audio'] },
  ],
  queryType: 'simple',
  llmModel: 'main',
});

registry.register({
  name: 'general_knowledge',
  displayName: 'General Knowledge',
  description: 'Answer general questions unrelated to any specific entity or topic in the knowledge base',
  triggerSignals: [],
  parameters: [],
  queryType: 'general-knowledge',
  llmModel: 'lightweight',
});

registry.register({
  name: 'search_sql',
  displayName: 'SQL Precise Query',
  description: 'Precise count/statistics/filter/data retrieval queries (e.g., "how many", "list all", "which has the most", "distribution", "rank by")',
  triggerSignals: ['how many', 'count', 'list all', 'which has the most', 'distribution', 'rank by', 'who created', 'when was', 'total number'],
  parameters: [
    { name: 'category', description: 'Document category', required: false },
    { name: 'collection_name', description: 'Collection name', required: false },
    { name: 'date_from', description: 'Start date (YYYY-MM-DD)', required: false },
    { name: 'date_to', description: 'End date (YYYY-MM-DD)', required: false },
  ],
  queryType: 'sql',
  llmModel: 'lightweight',
});

registry.register({
  name: 'hybrid',
  displayName: 'Hybrid Recommendation Query',
  description: 'Recommendation queries requiring SQL candidates + LLM ranking (e.g., "recommend items matching X criteria")',
  triggerSignals: ['recommend', 'suggest', 'best for', 'most suitable'],
  parameters: [
    { name: 'category', description: 'Document category', required: false },
    { name: 'tags', description: 'Filter tags', required: false },
  ],
  queryType: 'hybrid',
  llmModel: 'main',
});

registry.register({
  name: 'multi_tool',
  displayName: 'Multi-Tool Composite Query',
  description: 'Composite queries involving two or more distinct needs (e.g., statistics + semantic recommendation, document info + collection info). Unlike hybrid (fixed SQL + LLM pattern), multi_tool freely composes any tools.',
  triggerSignals: ['and also', 'as well as', 'additionally', 'both'],
  parameters: [],
  queryType: 'multi-tool',
  llmModel: 'main',
});

export { ToolRegistry };
export default registry;
