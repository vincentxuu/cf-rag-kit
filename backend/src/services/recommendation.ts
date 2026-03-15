import { Env, AISource } from '../types';

function generateId(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

interface RecentActivity {
  memory_key: string;
  content: string;
}

export interface RecommendationPayload {
  answer: string;
  sources: AISource[];
  query: string;
  context_activity: RecentActivity[];
}

export class RecommendationService {
  constructor(private env: Env) {}

  /** Check whether the system-triggered daily recommendation limit (3) has been reached */
  async checkDailySystemLimit(userId: string): Promise<boolean> {
    const today = new Date().toISOString().slice(0, 10);
    const result = await this.env.DB.prepare(
      `SELECT COUNT(*) as count FROM user_recommendations
       WHERE user_id = ? AND triggered_by = 'system'
       AND date(created_at) = ?`
    )
      .bind(userId, today)
      .first<{ count: number }>();

    return (result?.count ?? 0) < 3;
  }

  /** Build a recommendation query string from recent user activity context */
  buildRecommendationQuery(recentActivity: RecentActivity[]): string {
    if (recentActivity.length === 0) {
      return 'I would like to explore the knowledge base. Please recommend the most useful documents or topics for a new user.';
    }

    const activityList = recentActivity
      .slice(0, 5)
      .map((a) => `${a.memory_key}: ${a.content}`)
      .join(', ');

    return `Based on my profile and interests (${activityList}), please recommend 3 relevant documents or topics I have not yet explored, ideally at the next level of complexity or a complementary direction.`;
  }

  /** Generate a recommendation and persist the result (or failure) to user_recommendations */
  async generate(userId: string, triggeredBy: 'system' | 'manual'): Promise<void> {
    const id = generateId();

    try {
      // Fetch the user's recent memory context (up to 5 entries)
      const activityResult = await this.env.DB.prepare(
        `SELECT memory_key, content
         FROM user_ai_memory
         WHERE user_id = ?
         ORDER BY updated_at DESC
         LIMIT 5`
      )
        .bind(userId)
        .all<RecentActivity>();

      const recentActivity = activityResult.results ?? [];
      const query = this.buildRecommendationQuery(recentActivity);

      // Call the AI model directly for recommendation (avoids circular dependency with QueryService)
      const modelRow = await this.env.DB.prepare(
        `SELECT value FROM ai_config WHERE key = 'llm_model'`
      ).first<{ value: string }>();
      const model = modelRow?.value ?? '@cf/google/gemma-3-12b-it';

      const aiResult = await (this.env.AI.run as Function)(model, {
        messages: [{ role: 'user', content: query }],
        max_tokens: 512,
      }) as { response?: string };

      const answer = aiResult.response ?? '';

      const payload: RecommendationPayload = {
        answer,
        sources: [],
        query,
        context_activity: recentActivity,
      };

      await this.env.DB.prepare(
        `INSERT INTO user_recommendations (id, user_id, triggered_by, status, recommendation, created_at)
         VALUES (?, ?, ?, 'success', ?, datetime('now'))`
      )
        .bind(id, userId, triggeredBy, JSON.stringify(payload))
        .run();
    } catch (error) {
      console.error('[RecommendationService] generate failed:', error);

      // Write failure record (best-effort — if this also fails only logs are available)
      try {
        await this.env.DB.prepare(
          `INSERT INTO user_recommendations (id, user_id, triggered_by, status, recommendation, created_at)
           VALUES (?, ?, ?, 'failed', NULL, datetime('now'))`
        )
          .bind(id, userId, triggeredBy)
          .run();
      } catch (dbError) {
        console.error('[RecommendationService] failed to write error record:', dbError);
      }
    }
  }
}
