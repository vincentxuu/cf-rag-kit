import { D1Database } from '@cloudflare/workers-types';
import { upsertMemory } from '../repositories/memory';

const LIGHTWEIGHT_MODEL = '@cf/meta/llama-3.1-8b-instruct';

// Memory extraction prompt: identify user-specific facts from the user's question only.
// Do not infer from AI responses — only extract what the user explicitly states about themselves.
const MEMORY_EXTRACTION_PROMPT = `You are a memory extraction assistant. From the user's question below, identify information the user has explicitly stated about themselves.

Important rules:
- Only extract information the user explicitly expresses about themselves (e.g., "I am an expert in X", "I prefer Y", "I live in Z")
- Do not infer or guess — no assumptions from question style or phrasing
- Only use the following memory_key values (no others allowed):
  - expertise_level: the user's self-described skill or experience level (e.g., beginner, intermediate, expert)
  - preferred_region: geographic preference (e.g., Europe, Southeast Asia)
  - preferred_style: preferred approach or style (e.g., visual learner, hands-on, structured)
  - preferred_topic: favorite topic or subject area (e.g., machine learning, history, cooking)
  - goals: stated goals or aspirations (e.g., "I want to learn Python")
- memory_type must be one of: preference, behavior, fact
- Output at most 3 memory items
- If no matching information is found, output an empty array []

Output JSON array format. Each item must include: memory_key, memory_type, content
Example: [{"memory_key":"expertise_level","memory_type":"fact","content":"beginner"}]

User question: {query}

Output (JSON only, no other text):`;

interface MemoryItem {
  memory_key: string;
  memory_type: string;
  content: string;
}

const VALID_MEMORY_KEYS = new Set([
  'expertise_level', 'preferred_region', 'preferred_style', 'preferred_topic', 'goals',
]);
const VALID_MEMORY_TYPES = new Set(['preference', 'behavior', 'fact']);

/**
 * Extract user-relevant facts from a query and persist them as memory records.
 * Designed to run asynchronously via waitUntil() — failures are silently ignored
 * so the main query is never affected.
 */
export async function extractMemoriesFromQuery(
  query: string,
  userId: string,
  db: D1Database,
  ai: Ai,  // Cloudflare Workers AI binding
  gatewayOptions?: { gateway?: { id: string } }
): Promise<void> {
  try {
    const prompt = MEMORY_EXTRACTION_PROMPT.replace('{query}', query);
    const result = await ai.run(
      LIGHTWEIGHT_MODEL,
      { messages: [{ role: 'user', content: prompt }], max_tokens: 300 },
      gatewayOptions
    ) as { response?: string };

    const raw = result.response?.trim() ?? '';
    if (!raw) return;

    // Parse the JSON array; the model may include surrounding text
    let items: MemoryItem[] = [];
    try {
      const jsonMatch = raw.match(/\[[\s\S]*\]/);
      if (!jsonMatch) return;
      items = JSON.parse(jsonMatch[0]) as MemoryItem[];
    } catch {
      return;
    }

    if (!Array.isArray(items)) return;

    for (const item of items.slice(0, 3)) {
      if (!item.memory_key || !item.memory_type || !item.content) continue;
      if (!VALID_MEMORY_KEYS.has(item.memory_key)) continue;
      if (!VALID_MEMORY_TYPES.has(item.memory_type)) continue;
      if (item.content.trim() === '') continue;

      await upsertMemory(
        userId,
        item.memory_key,
        item.memory_type as 'preference' | 'behavior' | 'fact',
        item.content.trim(),
        db
      );
    }
  } catch {
    // Extraction failure must not affect the main query — silently ignore all errors
  }
}
