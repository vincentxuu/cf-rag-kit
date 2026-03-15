// Personalization utilities for building context-aware system prompts

/**
 * Build a personalized system prompt by injecting user memory and activity context.
 * Falls back gracefully when no personalization data is available.
 */
export function buildPersonalizedSystemPrompt(
  memorySummary: string | null,
  activityContext: string | null,
  expertiseLevel: number | null,
  basePrompt: string,
): string {
  if (!memorySummary && !activityContext && expertiseLevel === null) {
    return basePrompt;
  }

  const parts: string[] = [];

  if (memorySummary) {
    parts.push(`User context: ${memorySummary}`);
  }

  if (activityContext) {
    parts.push(`Recent activity: ${activityContext}`);
  }

  if (expertiseLevel !== null) {
    const levelLabel = expertiseLevel >= 80 ? 'expert' : expertiseLevel >= 50 ? 'intermediate' : 'beginner';
    parts.push(`User expertise level: ${levelLabel} (${expertiseLevel}/100)`);
  }

  if (parts.length === 0) return basePrompt;

  return `${parts.join('\n')}\n\n${basePrompt}`;
}
