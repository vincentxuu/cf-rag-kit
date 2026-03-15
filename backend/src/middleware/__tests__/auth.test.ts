import { describe, it, expect } from 'vitest'
import { Hono } from 'hono'
import { authMiddleware } from '../auth'

describe('authMiddleware', () => {
  it('rejects requests without Authorization header', async () => {
    const app = new Hono()
    app.use('*', authMiddleware)
    app.get('/test', (c) => c.json({ ok: true }))

    const res = await app.request('/test')
    expect(res.status).toBe(401)
  })

  it('rejects requests with malformed Bearer token', async () => {
    const app = new Hono()
    app.use('*', authMiddleware)
    app.get('/test', (c) => c.json({ ok: true }))

    const res = await app.request('/test', {
      headers: { Authorization: 'Bearer not-a-valid-jwt' }
    })
    expect(res.status).toBe(401)
  })
})
