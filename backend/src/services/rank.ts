import { D1Database } from '@cloudflare/workers-types';

// Tier IDs used throughout the system
export type TierId = 'free' | 'starter' | 'pro' | 'enterprise';

export interface UserRank {
  user_id: string;
  score: number;
  rank_id: TierId;
  rank_override_id: TierId | null;
  daily_ai_used: number;
  daily_ai_limit: number;
  daily_token_used: number;
  daily_token_limit: number;
  last_reset_date: string;
  last_score_calculated_at: string | null;
  updated_at: string;
}

// TODO: import from @cf-rag-kit/types after Task 14
export type RankScoreBreakdown = {
  profile_completeness: number  // max 20
  activity_count: number        // max 40
  content_count: number         // max 40
  total: number
}

export interface UserRankDetail extends UserRank {
  rank_display_name: string;
  score_breakdown: RankScoreBreakdown;
}

// Tier thresholds — must match the quota_tiers table
const RANK_THRESHOLDS: { id: TierId; min_score: number; daily_ai_limit: number; daily_token_limit: number }[] = [
  { id: 'enterprise', min_score: 100, daily_ai_limit: 24, daily_token_limit: 60000 },
  { id: 'pro',        min_score: 70,  daily_ai_limit: 12, daily_token_limit: 30000 },
  { id: 'starter',    min_score: 20,  daily_ai_limit: 6,  daily_token_limit: 15000 },
  { id: 'free',       min_score: 0,   daily_ai_limit: 2,  daily_token_limit: 5000  },
];

const RANK_DISPLAY: Record<TierId, string> = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  enterprise: 'Enterprise',
};

/** Map a numeric score to the matching tier */
export function scoreToRank(score: number): TierId {
  return (RANK_THRESHOLDS.find(r => score >= r.min_score) ?? RANK_THRESHOLDS[3]).id;
}

function scoreToRankFull(score: number): { id: TierId; daily_ai_limit: number; daily_token_limit: number } {
  return RANK_THRESHOLDS.find(r => score >= r.min_score) ?? RANK_THRESHOLDS[3];
}

/** Calculate user score from generic activity signals */
export async function calculateUserScore(userId: string, db: D1Database): Promise<RankScoreBreakdown> {
  const [userRow, memoryRow, chatRow] = await Promise.all([
    db.prepare('SELECT last_active_at FROM users WHERE id = ?').bind(userId).first<{ last_active_at: string | null }>(),
    db.prepare('SELECT COUNT(*) as cnt FROM user_ai_memory WHERE user_id = ?').bind(userId).first<{ cnt: number }>(),
    db.prepare('SELECT COUNT(*) as cnt FROM chat_messages WHERE user_id = ?').bind(userId).first<{ cnt: number }>(),
  ]);

  // Profile completeness: up to 20 points based on last_active_at being recent
  const profile_completeness = userRow?.last_active_at ? 20 : 0;

  // Activity count: memory items stored, up to 40 points (2 pts each, max 20 items)
  const activity_count = Math.min((memoryRow?.cnt ?? 0) * 2, 40);

  // Content count: chat messages sent, up to 40 points (1 pt each, max 40 messages)
  const content_count = Math.min(chatRow?.cnt ?? 0, 40);

  const total = profile_completeness + activity_count + content_count;

  return { profile_completeness, activity_count, content_count, total };
}

/** Fetch the user's rank record; returns null if not found */
export async function getUserRank(userId: string, db: D1Database): Promise<UserRank | null> {
  return db
    .prepare('SELECT * FROM user_ranks WHERE user_id = ?')
    .bind(userId)
    .first<UserRank>();
}

/** Initialize a free-tier rank record on first use (INSERT OR IGNORE) */
export async function initUserRank(userId: string, db: D1Database): Promise<void> {
  await db
    .prepare(`
      INSERT OR IGNORE INTO user_ranks (user_id, score, rank_id, daily_ai_used, daily_ai_limit, daily_token_used, daily_token_limit, last_reset_date)
      VALUES (?, 0, 'free', 0, 2, 0, 5000, date('now'))
    `)
    .bind(userId)
    .run();
}

/** Recalculate and persist a single user's score and tier (skips tier update when rank_override_id is set) */
export async function updateUserRank(userId: string, db: D1Database): Promise<UserRank> {
  const breakdown = await calculateUserScore(userId, db);
  const current = await getUserRank(userId, db);

  if (current?.rank_override_id) {
    // Override active: update score only, leave tier and quota unchanged
    await db
      .prepare(`UPDATE user_ranks SET score = ?, last_score_calculated_at = datetime('now'), updated_at = datetime('now') WHERE user_id = ?`)
      .bind(breakdown.total, userId)
      .run();
  } else {
    const { id: rankId, daily_ai_limit, daily_token_limit } = scoreToRankFull(breakdown.total);
    await db
      .prepare(`
        INSERT INTO user_ranks (user_id, score, rank_id, daily_ai_used, daily_ai_limit, daily_token_used, daily_token_limit, last_reset_date, last_score_calculated_at)
        VALUES (?, ?, ?, 0, ?, 0, ?, date('now'), datetime('now'))
        ON CONFLICT(user_id) DO UPDATE SET
          score = excluded.score,
          rank_id = excluded.rank_id,
          daily_ai_limit = excluded.daily_ai_limit,
          daily_token_limit = excluded.daily_token_limit,
          last_score_calculated_at = excluded.last_score_calculated_at,
          updated_at = datetime('now')
      `)
      .bind(userId, breakdown.total, rankId, daily_ai_limit, daily_token_limit)
      .run();
  }

  return (await getUserRank(userId, db))!;
}

/** Cron job: reset daily AI usage and token counts for all users */
export async function resetDailyUsage(db: D1Database): Promise<void> {
  await db
    .prepare(`UPDATE user_ranks SET daily_ai_used = 0, daily_token_used = 0, last_reset_date = date('now'), updated_at = datetime('now')`)
    .run();
}

/** Atomically deduct one request and estimated tokens; returns number of rows changed (0 = quota exceeded) */
export async function deductQuotaAndToken(userId: string, estimatedTokens: number, db: D1Database): Promise<number> {
  const result = await db
    .prepare(`
      UPDATE user_ranks
      SET daily_ai_used = daily_ai_used + 1,
          daily_token_used = daily_token_used + ?,
          updated_at = datetime('now')
      WHERE user_id = ?
        AND daily_ai_used < daily_ai_limit
        AND daily_token_used + ? <= daily_token_limit
    `)
    .bind(estimatedTokens, userId, estimatedTokens)
    .run();
  return result.meta.changes;
}

/** Determine whether the quota failure was a request limit or token limit exceeded */
export async function getUserQuotaStatus(userId: string, estimatedTokens: number, db: D1Database): Promise<{
  requestExceeded: boolean;
  tokenExceeded: boolean;
}> {
  const rank = await getUserRank(userId, db);
  if (!rank) return { requestExceeded: true, tokenExceeded: false };
  return {
    requestExceeded: rank.daily_ai_used >= rank.daily_ai_limit,
    // Check if current used + this request's estimate would exceed the limit (matches deductQuotaAndToken condition)
    tokenExceeded: rank.daily_token_used + estimatedTokens > rank.daily_token_limit,
  };
}

/** Correct token usage after LLM completion: apply the delta between actual and estimated tokens */
export async function addTokenUsage(userId: string, actualTokens: number, estimatedTokens: number, db: D1Database): Promise<void> {
  const diff = actualTokens - estimatedTokens;
  if (diff === 0) return;
  await db
    .prepare(`
      UPDATE user_ranks
      SET daily_token_used = MAX(0, daily_token_used + ?),
          updated_at = datetime('now')
      WHERE user_id = ?
    `)
    .bind(diff, userId)
    .run();
}

/** Cron job: batch recalculate ranks for all active users (rank_override_id users get score-only updates) */
export async function recalculateAllRanks(db: D1Database): Promise<void> {
  const users = await db
    .prepare('SELECT id FROM users WHERE is_active = 1')
    .all<{ id: string }>();

  for (const user of (users.results ?? [])) {
    try {
      await updateUserRank(user.id, db);
    } catch (err) {
      console.error(`[rank] Failed to recalculate rank for user ${user.id}:`, err);
    }
  }
}

/** Fetch full rank detail with score breakdown (admin use) */
export async function getUserRankDetail(userId: string, db: D1Database): Promise<UserRankDetail | null> {
  const rank = await getUserRank(userId, db);
  if (!rank) return null;

  const breakdown = await calculateUserScore(userId, db);

  return {
    ...rank,
    rank_display_name: RANK_DISPLAY[rank.rank_id] ?? rank.rank_id,
    score_breakdown: breakdown,
  };
}
