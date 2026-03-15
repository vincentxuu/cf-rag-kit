import { D1Database } from '@cloudflare/workers-types';
import { SYSTEM_PROMPT } from '../utils/ai-prompts';

interface ActivityRow {
  memory_key: string;
  content: string;
  updated_at: string;
}

/** Fetch the most recent user activity entries from user_ai_memory (up to 10 records) */
export async function getRecentActivity(userId: string, db: D1Database): Promise<ActivityRow[]> {
  const result = await db
    .prepare(
      `SELECT memory_key, content, updated_at
       FROM user_ai_memory
       WHERE user_id = ?
       ORDER BY updated_at DESC
       LIMIT 10`
    )
    .bind(userId)
    .all<ActivityRow>();
  return result.results;
}

/** Build a short activity context string for injection into the system prompt */
export function buildActivityContext(activities: ActivityRow[]): string | null {
  if (activities.length === 0) return null;
  const items = activities
    .map((a) => `${a.memory_key}: ${a.content}`)
    .join(', ');
  return `Recent user context: ${items}`;
}

/** Estimate expertise level (0–100) from the expertise_level memory key; returns null when insufficient data */
export function estimateExpertiseLevel(activities: ActivityRow[]): number | null {
  const expertiseItem = activities.find((a) => a.memory_key === 'expertise_level');
  if (!expertiseItem) return null;

  const content = expertiseItem.content.toLowerCase();
  if (content.includes('expert') || content.includes('advanced')) return 90;
  if (content.includes('intermediate') || content.includes('mid')) return 55;
  if (content.includes('beginner') || content.includes('novice') || content.includes('new')) return 20;

  // Attempt numeric parse (e.g., "75")
  const numeric = parseInt(content, 10);
  if (!isNaN(numeric) && numeric >= 0 && numeric <= 100) return numeric;

  return null;
}

/**
 * Build a personalized system prompt by prepending user memory and activity context
 * to the base system prompt. Falls back to basePrompt when no personalization data
 * is available.
 */
export function buildPersonalizedSystemPrompt(
  memorySummary: string | null,
  activityContext: string | null,
  expertiseLevel: number | null,
  basePrompt: string = SYSTEM_PROMPT
): string {
  const parts: string[] = [];

  if (memorySummary) {
    parts.push(`[User profile]\n${memorySummary}`);
  }
  if (activityContext) {
    parts.push(`[Recent activity]\n${activityContext}`);
  }
  if (expertiseLevel !== null) {
    const levelLabel = expertiseLevel >= 80 ? 'expert' : expertiseLevel >= 50 ? 'intermediate' : 'beginner';
    parts.push(`[Estimated expertise level] ${levelLabel} (score: ${expertiseLevel}/100, based on activity history)`);
  }

  if (parts.length === 0) return basePrompt;

  return `${parts.join('\n\n')}\n\n${basePrompt}`;
}
