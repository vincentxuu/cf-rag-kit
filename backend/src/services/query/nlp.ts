/**
 * Domain-specific NLP filter extraction stubs.
 * Implement these functions to add intelligent filter parsing for your domain.
 */

export function extractTagFilter(query: string): string[] {
  // TODO: implement domain-specific tag extraction
  return [];
}

export function extractCategoryFilter(query: string): string | undefined {
  // TODO: implement domain-specific category extraction
  return undefined;
}

export function extractDateFilter(query: string): { from?: string; to?: string } {
  // TODO: implement date range extraction
  return {};
}

export function isContextDependentQuery(query: string): boolean {
  const contextPhrases = ['follow up', 'as mentioned', 'that one', 'it', 'they', 'the same'];
  return contextPhrases.some((p) => query.toLowerCase().includes(p));
}
