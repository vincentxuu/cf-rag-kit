import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import type { Env } from './types'

const app = new Hono<{ Bindings: Env }>()

app.use('*', logger())
app.use('/api/*', cors())

app.get('/health', (c) => c.json({ status: 'ok' }))

// Routes will be mounted here in Tasks 12-13

export default app
