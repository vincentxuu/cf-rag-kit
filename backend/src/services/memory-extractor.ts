// Memory extractor: asynchronously extract and persist user insights from queries

/**
 * Extract user-relevant facts from a query and store them as memories.
 * This function is designed to run asynchronously via waitUntil() — it must not throw.
 */
export async function extractMemoriesFromQuery(
  query: string,
  userId: string,
  db: D1Database,
  ai: Ai,
  gatewayOptions?: { gateway: { id: string } },
): Promise<void> {
  // Stub: to be implemented in Task 11 (Supporting Services)
  // In production: call LLM to extract structured user facts, then upsert to user_memories table
  void query;
  void userId;
  void db;
  void ai;
  void gatewayOptions;
}
