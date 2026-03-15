import { createMiddleware } from 'hono/factory'
import * as jose from 'jose'
import { Env, JwtPayload } from '../types'

// ============================================================
// Helpers
// ============================================================

function getJwtSecret(env: Env): Uint8Array {
  if (!env.JWT_SECRET) {
    throw new Error('JWT_SECRET is not configured')
  }
  return new TextEncoder().encode(env.JWT_SECRET)
}

/**
 * Update the user's last_active_at timestamp using a throttled strategy:
 * only writes to the DB if the last update was more than 24 hours ago.
 * This minimises unnecessary DB writes while keeping activity tracking accurate.
 */
async function updateLastActiveAt(db: D1Database, userId: string): Promise<void> {
  await db
    .prepare(`
      UPDATE users
      SET last_active_at = datetime('now')
      WHERE id = ?
        AND (
          last_active_at IS NULL
          OR datetime(last_active_at, '+24 hours') <= datetime('now')
        )
    `)
    .bind(userId)
    .run()
}

// ============================================================
// Hono context extension
// NOTE: `user.sub` is the canonical user ID — never use `user.id`.
// ============================================================

declare module 'hono' {
  interface ContextVariableMap {
    user: JwtPayload
    userId: string
  }
}

// ============================================================
// authMiddleware — required authentication
// ============================================================

export const authMiddleware = createMiddleware<{ Bindings: Env }>(
  async (c, next) => {
    const authHeader = c.req.header('Authorization')

    if (!authHeader || !authHeader.startsWith('Bearer ')) {
      return c.json(
        {
          success: false,
          error: 'Unauthorized',
          message: 'Missing or invalid authorization header',
        },
        401
      )
    }

    const token = authHeader.substring(7)

    try {
      const secret = getJwtSecret(c.env)
      const { payload } = await jose.jwtVerify(token, secret, {
        issuer: c.env.JWT_ISSUER,
      })

      const user = payload as unknown as JwtPayload
      c.set('user', user)
      // `sub` is the JWT standard subject claim — stores the user ID
      c.set('userId', user.sub)

      // Update last_active_at at most once per 24 hours to reduce DB writes
      try {
        await updateLastActiveAt(c.env.DB, user.sub)
      } catch (error) {
        // Non-fatal: activity tracking failure must not block the request
        console.error('Failed to update last_active_at:', error)
      }

      await next()
    } catch (error) {
      if (error instanceof jose.errors.JWTExpired) {
        return c.json(
          {
            success: false,
            error: 'Token Expired',
            message: 'Access token has expired',
          },
          401
        )
      }

      return c.json(
        {
          success: false,
          error: 'Unauthorized',
          message: 'Invalid token',
        },
        401
      )
    }
  }
)

// ============================================================
// optionalAuthMiddleware — auth is best-effort; continues on failure
// ============================================================

export const optionalAuthMiddleware = createMiddleware<{ Bindings: Env }>(
  async (c, next) => {
    const authHeader = c.req.header('Authorization')

    if (authHeader && authHeader.startsWith('Bearer ')) {
      const token = authHeader.substring(7)

      try {
        const secret = new TextEncoder().encode(c.env.JWT_SECRET)
        const { payload } = await jose.jwtVerify(token, secret, {
          issuer: c.env.JWT_ISSUER,
        })

        const user = payload as unknown as JwtPayload
        c.set('user', user)
        c.set('userId', user.sub)

        // Best-effort activity tracking — same 24-hour throttle
        try {
          await updateLastActiveAt(c.env.DB, user.sub)
        } catch (error) {
          console.error('Failed to update last_active_at:', error)
        }
      } catch {
        // Silently ignore invalid/expired tokens in optional auth
      }
    }

    await next()
  }
)

// ============================================================
// adminMiddleware — must follow authMiddleware in the chain
// ============================================================

export const adminMiddleware = createMiddleware<{ Bindings: Env }>(
  async (c, next) => {
    const user = c.get('user')

    if (!user || user.role !== 'admin') {
      return c.json(
        {
          success: false,
          error: 'Forbidden',
          message: 'Admin access required',
        },
        403
      )
    }

    await next()
  }
)

// ============================================================
// Token generation utilities
// ============================================================

/**
 * Generate a short-lived (15 min) access token.
 * Payload must include `sub` (user ID), `email`, and `role`.
 */
export async function generateAccessToken(
  env: Env,
  payload: { sub: string; email: string; role: string }
): Promise<string> {
  const secret = getJwtSecret(env)

  return await new jose.SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(env.JWT_ISSUER)
    .setIssuedAt()
    .setExpirationTime('15m')
    .sign(secret)
}

/**
 * Generate a long-lived (7 day) refresh token.
 * Only embeds `sub` (user ID) to keep the payload minimal.
 */
export async function generateRefreshToken(
  env: Env,
  payload: { sub: string }
): Promise<string> {
  const secret = getJwtSecret(env)

  return await new jose.SignJWT(payload)
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(env.JWT_ISSUER)
    .setIssuedAt()
    .setExpirationTime('7d')
    .sign(secret)
}
