import { Hono } from 'hono';
import { streamSSE } from 'hono/streaming';
import { z } from 'zod';
import type { Env } from '../types';
import { authMiddleware, adminMiddleware } from '../middleware/auth';
import { QueryService } from '../services/query';
import { TimeoutError } from '../utils/timeout';
import { checkAiRateLimit } from '../middleware/rateLimit';
import { IndexingService } from '../services/indexing';
import { EmbeddingService } from '../services/embedding';
import {
  getUserRank,
  initUserRank,
  resetDailyUsage,
  deductQuotaAndToken,
  getUserQuotaStatus,
  addTokenUsage,
} from '../services/rank';
import { checkInput, checkOutput, GuardrailError, type GuardrailsInputTrace } from '../utils/guardrails';
import { SYSTEM_PROMPT } from '../utils/ai-prompts';
import { RecommendationService } from '../services/recommendation';
import { getUserMemories, deleteMemory } from '../repositories/memory';

const RANK_DISPLAY: Record<string, string> = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  enterprise: 'Enterprise',
};

const aiRoutes = new Hono<{ Bindings: Env }>();

// =============================================
// Request Schemas
// =============================================

const chatMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string(),
});

const askSchema = z.object({
  query: z.string().min(2, 'Query must be at least 2 characters').max(500, 'Query cannot exceed 500 characters'),
  limit: z.number().int().min(1).max(20).optional().default(5),
  include_sources: z.boolean().optional().default(true),
  no_cache: z.boolean().optional().default(false),
  chat_history: z.array(chatMessageSchema).max(20).optional(),
});

const feedbackSchema = z.object({
  query_id: z.string().min(1, 'query_id is required'),
  score: z.number().int().min(1).max(5, 'Score must be between 1 and 5'),
  text: z.string().max(500).optional(),
});

const indexSchema = z.object({
  type: z.enum(['document', 'collection', 'all']).default('all'),
  reindex: z.boolean().optional().default(false),
  offset: z.number().int().min(0).optional().default(0),
  limit: z.number().int().min(10).max(150).optional().default(100),
});

const createMessageSchema = z.object({
  role: z.enum(['user', 'assistant']),
  content: z.string().min(1),
  suggested_questions: z.array(z.string()).optional(),
  query_id: z.string().optional(),
});

// =============================================
// POST /ask - RAG query with optional SSE streaming
// =============================================

aiRoutes.post('/ask', authMiddleware, async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = askSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const body = parseResult.data;
  const userId = c.get('userId') as string;
  const isAdmin = c.get('user')?.role === 'admin';
  const db = c.env.DB;

  // IP rate limit (checked before quota deduction; failures do not consume quota)
  if (!isAdmin) {
    const ip = c.req.header('cf-connecting-ip') || c.req.header('x-forwarded-for') || 'unknown';
    const rateCheck = await checkAiRateLimit(c.env.CACHE, ip, 20);
    if (!rateCheck.allowed) {
      c.header('Retry-After', String(rateCheck.retryAfter ?? 60));
      return c.json(
        {
          success: false,
          error: 'rate_limited',
          message: `Too many requests. Please retry after ${rateCheck.retryAfter} seconds.`,
        },
        429
      );
    }
  }

  // Input guardrails (validated before quota deduction)
  let guardrailsInputTrace: GuardrailsInputTrace | null = null;
  try {
    guardrailsInputTrace = await checkInput(body.query, db);
  } catch (err) {
    if (err instanceof GuardrailError) {
      const guardErr = err as GuardrailError;
      const blockedTrace = JSON.stringify({
        guardrails_input: {
          passed: false,
          triggered_check: guardErr.reason,
          matched_pattern: guardErr.matchedPattern,
          query_length: body.query.length,
        },
      });
      c.executionCtx.waitUntil(
        db
          .prepare(
            `INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
             VALUES (?, ?, ?, '', '[]', 0, 0, 'guardrails_blocked', '', 0, 0, 0, 0, 0, ?)`
          )
          .bind(crypto.randomUUID(), userId, body.query.slice(0, 500), blockedTrace)
          .run()
          .catch(() => {})
      );
      return c.json({ success: false, error: 'InvalidInput', message: guardErr.message }, 400);
    }
    throw err;
  }

  // Estimate token count for atomic quota deduction
  // Conservative estimate: ~5 documents × 400 chars = 2000 context chars
  const ESTIMATED_CONTEXT_LENGTH = 2000;
  const estimatedTokens = Math.ceil(
    (SYSTEM_PROMPT.length + ESTIMATED_CONTEXT_LENGTH + body.query.length) / 2
  );

  const startTime = Date.now();
  const extraTrace: Record<string, unknown> = {
    guardrails_input: guardrailsInputTrace,
    startTime,
  };

  // Admins bypass quota checks
  if (!isAdmin) {
    const today = new Date().toISOString().slice(0, 10);

    await initUserRank(userId, db);

    let rank = await getUserRank(userId, db);
    if (rank && rank.last_reset_date !== today) {
      await resetDailyUsage(db);
      rank = await getUserRank(userId, db);
    }

    const quotaChanges = await deductQuotaAndToken(userId, estimatedTokens, db);

    if (quotaChanges === 0) {
      const quotaStatus = await getUserQuotaStatus(userId, estimatedTokens, db);
      const resets_at = new Date();
      resets_at.setUTCHours(0, 0, 0, 0);
      if (resets_at <= new Date()) resets_at.setDate(resets_at.getDate() + 1);
      const baseData = {
        tier: rank?.rank_id ?? 'free',
        tier_display: RANK_DISPLAY[rank?.rank_id ?? 'free'],
        daily_limit: rank?.daily_ai_limit ?? 2,
        daily_used: rank?.daily_ai_used ?? 0,
        resets_at: resets_at.toISOString(),
      };
      if (quotaStatus.tokenExceeded) {
        return c.json(
          {
            success: false,
            error: 'token_quota_exceeded',
            message: 'Daily token quota exhausted. Quota resets at midnight UTC. Upgrade your tier for more tokens.',
            data: baseData,
          },
          429
        );
      }
      return c.json(
        {
          success: false,
          error: 'quota_exceeded',
          message: 'Daily AI query limit reached. Quota resets at midnight UTC. Upgrade your tier for more queries.',
          data: baseData,
        },
        429
      );
    }

    extraTrace.quota_check = {
      rank: rank?.rank_id ?? 'free',
      daily_ai_used: rank?.daily_ai_used ?? 0,
      daily_ai_limit: rank?.daily_ai_limit ?? 2,
      estimated_tokens: estimatedTokens,
      result: 'passed',
    };
  } else {
    extraTrace.quota_check = {
      rank: 'admin',
      daily_ai_used: 0,
      daily_ai_limit: -1,
      estimated_tokens: estimatedTokens,
      result: 'admin_bypass',
    };
  }

  const streamMode = c.req.query('stream') === 'true';

  // SSE streaming mode
  if (streamMode) {
    let streamCompleted = false;
    return streamSSE(c, async (stream) => {
      try {
        const queryService = new QueryService(c.env);
        const result = await queryService.askStream(
          body,
          userId,
          async (data) => {
            await stream.writeSSE({ data });
          },
          c.executionCtx,
          extraTrace
        );

        // Reconcile actual token usage against estimate
        if (!isAdmin) {
          const logRow = await db
            .prepare(`SELECT token_count FROM ai_query_logs WHERE id = ?`)
            .bind(result.query_id)
            .first<{ token_count: number | null }>();
          await addTokenUsage(userId, logRow?.token_count ?? estimatedTokens, estimatedTokens, db);
        }

        let quotaRemaining = -1;
        if (!isAdmin) {
          const updatedRank = await getUserRank(userId, db);
          if (updatedRank) {
            quotaRemaining = Math.max(0, updatedRank.daily_ai_limit - updatedRank.daily_ai_used);
          }
        }

        await stream.writeSSE({
          data: JSON.stringify({
            type: 'done',
            query_id: result.query_id,
            answer: result.answer,
            sources: result.sources,
            suggested_questions: result.suggested_questions,
            quota_remaining: quotaRemaining,
          }),
        });
        streamCompleted = true;
      } catch (error) {
        // Refund pre-deducted quota on stream failure
        if (!isAdmin && !streamCompleted) {
          await db
            .prepare(
              `UPDATE user_ranks SET daily_ai_used = MAX(0, daily_ai_used - 1), daily_token_used = MAX(0, daily_token_used - ?), updated_at = datetime('now') WHERE user_id = ?`
            )
            .bind(estimatedTokens, userId)
            .run();
        }
        console.error('AI ask stream error:', error);
      }
    });
  }

  // Non-streaming mode
  try {
    const queryService = new QueryService(c.env);
    const aiResult = await queryService.ask(body, userId, c.executionCtx, undefined, extraTrace);

    // Reconcile actual token usage against estimate
    if (!isAdmin) {
      const logRow = await db
        .prepare(`SELECT token_count FROM ai_query_logs WHERE id = ?`)
        .bind(aiResult.query_id)
        .first<{ token_count: number | null }>();
      await addTokenUsage(userId, logRow?.token_count ?? estimatedTokens, estimatedTokens, db);
    }

    // Output guardrails — second pass at the route layer
    const { output: filteredAnswer } = checkOutput(aiResult.answer);

    let quota = null;
    if (!isAdmin) {
      const updatedRank = await getUserRank(userId, db);
      quota = updatedRank
        ? {
            tier: updatedRank.rank_id,
            tier_display: RANK_DISPLAY[updatedRank.rank_id] ?? updatedRank.rank_id,
            daily_limit: updatedRank.daily_ai_limit,
            daily_used: updatedRank.daily_ai_used,
            remaining: Math.max(0, updatedRank.daily_ai_limit - updatedRank.daily_ai_used),
          }
        : null;
    }

    return c.json({ success: true, data: { ...aiResult, answer: filteredAnswer, quota } });
  } catch (error) {
    // Refund pre-deducted quota for all error types
    if (!isAdmin) {
      await db
        .prepare(
          `UPDATE user_ranks SET daily_ai_used = MAX(0, daily_ai_used - 1), daily_token_used = MAX(0, daily_token_used - ?), updated_at = datetime('now') WHERE user_id = ?`
        )
        .bind(estimatedTokens, userId)
        .run();
    }
    console.error('AI ask error:', error);

    const errorType =
      error instanceof TimeoutError
        ? 'pipeline_timeout'
        : (error as any)?.code === 'CIRCUIT_BREAKER_OPEN'
        ? 'circuit_breaker_rejected'
        : 'internal_error';
    c.executionCtx.waitUntil(
      db
        .prepare(
          `INSERT INTO ai_query_logs (id, user_id, query, response, sources, latency_ms, token_count, query_type, model_used, retrieval_score, self_reflection_triggered, is_high_consumption, cache_hit, hyde_triggered, pipeline_trace)
           VALUES (?, ?, ?, '', '[]', ?, 0, ?, '', 0, 0, 0, 0, 0, ?)`
        )
        .bind(
          crypto.randomUUID(),
          userId,
          body.query.slice(0, 500),
          Date.now() - ((extraTrace?.startTime as number) || Date.now()),
          errorType,
          JSON.stringify({
            error: errorType,
            ...(error instanceof TimeoutError ? { timeout_ms: (error as TimeoutError).timeoutMs } : {}),
            ...((error as any)?.circuitBreaker ?? {}),
          })
        )
        .run()
        .catch(() => {})
    );

    if (error instanceof TimeoutError) {
      return c.json(
        { success: false, error: 'pipeline_timeout', message: 'Query processing timed out. Please try again later.' },
        408
      );
    }
    if ((error as any)?.code === 'CIRCUIT_BREAKER_OPEN') {
      return c.json(
        { success: false, error: 'service_unavailable', message: 'AI service temporarily unavailable. Please try again later.' },
        503
      );
    }
    return c.json(
      { success: false, error: 'AIError', message: 'AI service is temporarily unavailable. Please try again later.' },
      500
    );
  }
});

// =============================================
// GET /quota/me - Get current user quota status
// =============================================

aiRoutes.get('/quota/me', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const isAdmin = c.get('user')?.role === 'admin';
  const db = c.env.DB;

  if (isAdmin) {
    return c.json({
      success: true,
      data: {
        tier: 'admin',
        tier_display: 'Admin',
        daily_limit: -1,
        daily_used: 0,
        remaining: -1,
        score: 0,
        resets_at: null,
        token_limit: -1,
        token_used: 0,
        token_remaining: -1,
      },
    });
  }

  const today = new Date().toISOString().slice(0, 10);

  await initUserRank(userId, db);
  let rank = await getUserRank(userId, db);

  if (rank && rank.last_reset_date !== today) {
    await resetDailyUsage(db);
    rank = await getUserRank(userId, db);
  }

  if (!rank) return c.json({ success: false, error: 'NotFound' }, 404);

  const resets_at = new Date();
  resets_at.setUTCHours(0, 0, 0, 0);
  if (resets_at <= new Date()) resets_at.setDate(resets_at.getDate() + 1);

  return c.json({
    success: true,
    data: {
      tier: rank.rank_id,
      tier_display: RANK_DISPLAY[rank.rank_id] ?? rank.rank_id,
      daily_limit: rank.daily_ai_limit,
      daily_used: rank.daily_ai_used,
      remaining: Math.max(0, rank.daily_ai_limit - rank.daily_ai_used),
      score: rank.score,
      resets_at: resets_at.toISOString(),
      token_limit: rank.daily_token_limit,
      token_used: rank.daily_token_used,
      token_remaining: Math.max(0, rank.daily_token_limit - rank.daily_token_used),
    },
  });
});

// =============================================
// GET /search - Semantic vector search
// =============================================

aiRoutes.get('/search', async (c) => {
  const q = c.req.query('q');
  if (!q || q.length < 2) {
    return c.json({ success: false, error: 'ValidationError', message: 'Search query must be at least 2 characters' }, 400);
  }

  const type = c.req.query('type') as string | undefined;
  const limitStr = c.req.query('limit');
  const category = c.req.query('category');
  const collection_id = c.req.query('collection_id');
  const limit = limitStr ? Math.min(parseInt(limitStr, 10) || 10, 50) : 10;

  try {
    const queryService = new QueryService(c.env);
    const result = await queryService.search({
      query: q,
      type,
      limit,
      filters: {
        category,
        collection_id,
      },
    });
    return c.json({ success: true, data: result });
  } catch (error) {
    console.error('AI search error:', error);
    return c.json(
      { success: false, error: 'AIError', message: 'Search service temporarily unavailable. Please try again later.' },
      500
    );
  }
});

// =============================================
// POST /feedback - Submit user feedback
// =============================================

aiRoutes.post('/feedback', async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = feedbackSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const { query_id, score, text } = parseResult.data;

  try {
    const result = await c.env.DB.prepare(
      `UPDATE ai_query_logs SET feedback_score = ?, feedback_text = ? WHERE id = ?`
    )
      .bind(score, text ?? null, query_id)
      .run();

    if (result.meta.changes === 0) {
      return c.json({ success: false, error: 'NotFound', message: 'Query log not found' }, 400);
    }

    const queryService = new QueryService(c.env);
    if (score <= 2) {
      await queryService.flagResponse(query_id, 'low_feedback');
    }

    const logRow = await c.env.DB.prepare(
      `SELECT auto_score FROM ai_query_logs WHERE id = ?`
    )
      .bind(query_id)
      .first<{ auto_score: number | null }>();

    if (logRow?.auto_score !== null && logRow?.auto_score !== undefined) {
      const normalizedFeedback = score <= 2 ? 1 : score === 3 ? 2 : score === 4 ? 3 : 4;
      if (Math.abs(normalizedFeedback - logRow.auto_score) >= 2) {
        await queryService.flagResponse(query_id, 'score_discrepancy');
      }
    }

    return c.json({ success: true, message: 'Thank you for your feedback!' });
  } catch (error) {
    console.error('AI feedback error:', error);
    return c.json(
      { success: false, error: 'DatabaseError', message: 'Failed to submit feedback. Please try again later.' },
      500
    );
  }
});

// =============================================
// Chat Session API
// =============================================

// POST /sessions - Create new chat session
aiRoutes.post('/sessions', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `INSERT INTO chat_sessions (id, user_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)`
  )
    .bind(id, userId, 'New conversation', now, now)
    .run();

  return c.json({ success: true, data: { id, title: 'New conversation', created_at: now } });
});

// GET /sessions - List my chat sessions
aiRoutes.get('/sessions', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const { results } = await c.env.DB.prepare(
    `SELECT id, title, created_at, updated_at FROM chat_sessions
     WHERE user_id = ? ORDER BY updated_at DESC LIMIT 20`
  )
    .bind(userId)
    .all();

  return c.json({ success: true, data: results });
});

// GET /sessions/:id/messages - Get messages for a session
aiRoutes.get('/sessions/:id/messages', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');

  const session = await c.env.DB.prepare(
    `SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?`
  )
    .bind(sessionId, userId)
    .first();

  if (!session) {
    return c.json({ success: false, error: 'NotFound', message: 'Session not found' }, 404);
  }

  const { results } = await c.env.DB.prepare(
    `SELECT id, role, content, suggested_questions, query_id, created_at
     FROM chat_messages WHERE session_id = ? ORDER BY created_at ASC`
  )
    .bind(sessionId)
    .all();

  return c.json({ success: true, data: results });
});

// DELETE /sessions/:id - Delete a session
aiRoutes.delete('/sessions/:id', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');

  const result = await c.env.DB.prepare(
    `DELETE FROM chat_sessions WHERE id = ? AND user_id = ?`
  )
    .bind(sessionId, userId)
    .run();

  if (result.meta.changes === 0) {
    return c.json({ success: false, error: 'NotFound', message: 'Session not found' }, 404);
  }

  return c.json({ success: true, message: 'Session deleted' });
});

// POST /sessions/:id/messages - Store a message
aiRoutes.post('/sessions/:id/messages', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const sessionId = c.req.param('id');

  const rawBody = await c.req.json().catch(() => null);
  const parseResult = createMessageSchema.safeParse(rawBody);
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const { role, content, suggested_questions, query_id } = parseResult.data;

  const session = await c.env.DB.prepare(
    `SELECT id FROM chat_sessions WHERE id = ? AND user_id = ?`
  )
    .bind(sessionId, userId)
    .first();

  if (!session) {
    return c.json({ success: false, error: 'NotFound', message: 'Session not found' }, 404);
  }

  const id = crypto.randomUUID();
  const now = Math.floor(Date.now() / 1000);

  await c.env.DB.prepare(
    `INSERT INTO chat_messages (id, session_id, role, content, suggested_questions, query_id, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  )
    .bind(
      id,
      sessionId,
      role,
      content,
      suggested_questions ? JSON.stringify(suggested_questions) : null,
      query_id ?? null,
      now
    )
    .run();

  if (role === 'user') {
    const title = content.slice(0, 50);
    await c.env.DB.prepare(
      `UPDATE chat_sessions SET updated_at = ?, title = CASE WHEN title = 'New conversation' THEN ? ELSE title END WHERE id = ?`
    )
      .bind(now, title, sessionId)
      .run();
  } else {
    await c.env.DB.prepare(`UPDATE chat_sessions SET updated_at = ? WHERE id = ?`)
      .bind(now, sessionId)
      .run();
  }

  return c.json({ success: true, data: { id } });
});

// =============================================
// POST /index - Trigger document indexing (admin only)
// =============================================

aiRoutes.post('/index', authMiddleware, adminMiddleware, async (c) => {
  const rawBody = await c.req.json().catch(() => null);
  const parseResult = indexSchema.safeParse(rawBody ?? {});
  if (!parseResult.success) {
    return c.json({ success: false, error: 'ValidationError', message: parseResult.error.message }, 400);
  }
  const { type, offset, limit } = parseResult.data;

  try {
    const indexingService = new IndexingService(c.env);
    // Generic reindex: for each type, use ai_documents as both source-of-truth and target
    const result = await indexingService.reindexFromDB(
      type,
      'ai_documents',
      (row) => ({
        text: (row.text as string) ?? '',
        metadata: row.metadata ? JSON.parse(row.metadata as string) : {},
      }),
      offset,
      limit,
      c.executionCtx
    );
    return c.json({
      success: true,
      message: `Indexing complete: ${result.indexed} succeeded, ${result.failed} failed`,
      data: result,
    });
  } catch (error) {
    console.error('AI index error:', error);
    return c.json(
      { success: false, error: 'IndexError', message: 'Indexing operation failed. Please try again later.' },
      500
    );
  }
});

// =============================================
// POST /recommendations - Manually trigger AI recommendations
// =============================================

aiRoutes.post('/recommendations', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const isAdmin = c.get('user')?.role === 'admin';
  const db = c.env.DB;

  if (!isAdmin) {
    const today = new Date().toISOString().slice(0, 10);
    await initUserRank(userId, db);

    let rank = await getUserRank(userId, db);
    if (rank && rank.last_reset_date !== today) {
      await resetDailyUsage(db);
      rank = await getUserRank(userId, db);
    }

    const result = await db
      .prepare(
        `UPDATE user_ranks SET daily_ai_used = daily_ai_used + 1, updated_at = datetime('now')
         WHERE user_id = ? AND daily_ai_used < daily_ai_limit`
      )
      .bind(userId)
      .run();

    if (result.meta.changes === 0) {
      const resets_at = new Date();
      resets_at.setUTCHours(0, 0, 0, 0);
      if (resets_at <= new Date()) resets_at.setDate(resets_at.getDate() + 1);
      const rankInfo = await getUserRank(userId, db);
      return c.json(
        {
          success: false,
          error: 'quota_exceeded',
          message: 'Daily AI query limit reached. Quota resets at midnight UTC.',
          data: {
            tier: rankInfo?.rank_id ?? 'free',
            tier_display: RANK_DISPLAY[rankInfo?.rank_id ?? 'free'],
            daily_limit: rankInfo?.daily_ai_limit ?? 2,
            daily_used: rankInfo?.daily_ai_used ?? 0,
            resets_at: resets_at.toISOString(),
          },
        },
        429
      );
    }
  }

  try {
    const recommendationService = new RecommendationService(c.env);
    await recommendationService.generate(userId, 'manual');

    const recommendation = await db
      .prepare(
        `SELECT * FROM user_recommendations
         WHERE user_id = ? AND triggered_by = 'manual' AND status = 'success'
         ORDER BY created_at DESC LIMIT 1`
      )
      .bind(userId)
      .first<{ id: string; triggered_by: string; status: string; recommendation: string; created_at: string }>();

    if (!recommendation) {
      throw new Error('Recommendation generation failed silently');
    }

    return c.json(
      {
        success: true,
        data: {
          id: recommendation.id,
          triggered_by: recommendation.triggered_by,
          status: recommendation.status,
          recommendation: JSON.parse(recommendation.recommendation),
          created_at: recommendation.created_at,
        },
      },
      201
    );
  } catch (error) {
    if (!isAdmin) {
      await db
        .prepare(`UPDATE user_ranks SET daily_ai_used = MAX(0, daily_ai_used - 1) WHERE user_id = ?`)
        .bind(userId)
        .run();
    }
    console.error('AI recommendations error:', error);
    return c.json(
      { success: false, error: 'AIError', message: 'Recommendation generation failed. Please try again later.' },
      500
    );
  }
});

// =============================================
// GET /recommendations - Get recommendation history
// =============================================

aiRoutes.get('/recommendations', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const db = c.env.DB;

  const limitParam = parseInt(c.req.query('limit') ?? '10', 10);
  const offset = parseInt(c.req.query('offset') ?? '0', 10);
  const limit = Math.min(Math.max(1, limitParam), 50);

  const [rows, totalRow] = await Promise.all([
    db
      .prepare(
        `SELECT id, triggered_by, status, recommendation, created_at
         FROM user_recommendations
         WHERE user_id = ? AND status = 'success'
         ORDER BY created_at DESC
         LIMIT ? OFFSET ?`
      )
      .bind(userId, limit, offset)
      .all<{ id: string; triggered_by: string; status: string; recommendation: string; created_at: string }>(),
    db
      .prepare(`SELECT COUNT(*) as count FROM user_recommendations WHERE user_id = ? AND status = 'success'`)
      .bind(userId)
      .first<{ count: number }>(),
  ]);

  return c.json({
    success: true,
    data: (rows.results ?? []).map((r) => ({
      id: r.id,
      triggered_by: r.triggered_by,
      status: r.status,
      recommendation: JSON.parse(r.recommendation),
      created_at: r.created_at,
    })),
    total: totalRow?.count ?? 0,
  });
});

// =============================================
// GET /health - Health check
// =============================================

aiRoutes.get('/health', async (c) => {
  try {
    const embeddingService = new EmbeddingService(c.env);
    await embeddingService.embed('health check');
    return c.json({ success: true, status: 'healthy', ai: true });
  } catch (error) {
    console.error('AI health check failed:', error);
    return c.json(
      {
        success: false,
        status: 'unhealthy',
        ai: false,
        error: error instanceof Error ? error.message : String(error),
      },
      500
    );
  }
});

// =============================================
// GET /memory - List user AI memories
// =============================================

aiRoutes.get('/memory', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const memories = await getUserMemories(userId, c.env.DB);
  return c.json({ success: true, data: memories });
});

// =============================================
// DELETE /memory/:id - Delete a memory entry
// =============================================

aiRoutes.delete('/memory/:id', authMiddleware, async (c) => {
  const userId = c.get('userId') as string;
  const memoryId = c.req.param('id');
  const deleted = await deleteMemory(userId, memoryId, c.env.DB);
  if (!deleted) {
    return c.json({ success: false, error: 'NotFound', message: 'Memory not found or access denied' }, 404);
  }
  return new Response(null, { status: 204 });
});

export default aiRoutes;
