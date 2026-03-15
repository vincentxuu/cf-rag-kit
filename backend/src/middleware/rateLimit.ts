import { Env } from '../types'

// ============================================================
// Shared interfaces
// ============================================================

interface RateLimitConfig {
  windowMs: number    // Time window in milliseconds
  maxRequests: number // Maximum requests allowed within the window
  keyPrefix: string   // KV key prefix to namespace rate-limit entries
}

interface RateLimitResult {
  allowed: boolean
  remaining: number
  retryAfter?: number // Seconds until the client may retry
}

// ============================================================
// checkRateLimit — sliding-window counter backed by Cloudflare KV
// ============================================================

/**
 * Generic sliding-window rate limiter.
 *
 * Stores an array of request timestamps in KV under
 * `{keyPrefix}:{identifier}`. On each call it:
 *   1. Removes timestamps outside the current window.
 *   2. Rejects the request if the count exceeds `maxRequests`.
 *   3. Otherwise records the new timestamp and returns `allowed: true`.
 */
export async function checkRateLimit(
  cache: KVNamespace,
  identifier: string,
  config: RateLimitConfig
): Promise<RateLimitResult> {
  const key = `${config.keyPrefix}:${identifier}`
  const now = Date.now()
  const windowStart = now - config.windowMs

  // Load existing request timestamps from KV
  const recordJson = await cache.get(key)
  const requests: number[] = recordJson ? JSON.parse(recordJson) : []

  // Drop timestamps that fall outside the sliding window
  const validRequests = requests.filter((timestamp) => timestamp > windowStart)

  if (validRequests.length >= config.maxRequests) {
    const oldestRequest = Math.min(...validRequests)
    const retryAfter = Math.ceil((oldestRequest + config.windowMs - now) / 1000)

    return {
      allowed: false,
      remaining: 0,
      retryAfter,
    }
  }

  // Record the current request and persist back to KV
  validRequests.push(now)
  await cache.put(key, JSON.stringify(validRequests), {
    // Add a 60-second buffer so KV GC happens after the window expires
    expirationTtl: Math.ceil(config.windowMs / 1000) + 60,
  })

  return {
    allowed: true,
    remaining: config.maxRequests - validRequests.length,
  }
}

// ============================================================
// checkAiRateLimit — per-minute, per-IP counter for AI endpoints
// ============================================================

/**
 * Lightweight per-minute rate limiter for AI query endpoints.
 *
 * Uses a simple KV counter keyed by `rate:ai:{ip}:{minute}` where
 * `minute` is the Unix epoch divided by 60. The key expires after
 * 120 seconds, ensuring no stale data accumulates.
 */
export async function checkAiRateLimit(
  cache: KVNamespace,
  ip: string,
  maxPerMinute: number
): Promise<{ allowed: boolean; retryAfter?: number }> {
  const minute = Math.floor(Date.now() / 60_000)
  const key = `rate:ai:${ip}:${minute}`

  const current = parseInt((await cache.get(key)) ?? '0', 10)

  if (current >= maxPerMinute) {
    // Seconds remaining in the current minute
    const retryAfter = 60 - (Math.floor(Date.now() / 1000) % 60)
    return { allowed: false, retryAfter: Math.max(1, retryAfter) }
  }

  await cache.put(key, String(current + 1), { expirationTtl: 120 })
  return { allowed: true }
}
