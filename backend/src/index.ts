import { Hono } from 'hono'
import { cors } from 'hono/cors'
import { logger } from 'hono/logger'
import type { Env } from './types'
import aiRoutes from './routes/ai'
import adminAiRoutes from './routes/admin-ai'

const app = new Hono<{ Bindings: Env }>()

app.use('*', logger())
app.use('/api/*', cors())

app.get('/health', (c) => c.json({ status: 'ok' }))

app.route('/api/v1/ai', aiRoutes)
app.route('/api/v1/admin/ai', adminAiRoutes)

export default app
