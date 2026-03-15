import { z } from 'zod'

export const AIAskRequestSchema = z.object({
  query: z.string().min(1).max(500),
  limit: z.number().int().min(1).max(20).optional(),
  include_sources: z.boolean().optional(),
  no_cache: z.boolean().optional(),
})

export const ChatSessionSchema = z.object({
  id: z.string(),
  title: z.string(),
})

export const FeedbackSchema = z.object({
  query_id: z.string(),
  score: z.number().int().min(1).max(5),
  text: z.string().optional(),
})
