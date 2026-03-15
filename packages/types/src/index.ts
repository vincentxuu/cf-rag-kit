// ============================================
// Quota / Rank Types
// ============================================

export type RankId = 'free' | 'starter' | 'pro' | 'enterprise'

export interface AiQuota {
  rank_id: RankId
  daily_ai_used: number
  daily_ai_limit: number
  daily_token_used: number
  daily_token_limit: number
  score: number
}

// TODO: rank.ts currently defines this locally — import from here after Task 14
export interface RankScoreBreakdown {
  profile_completeness: number   // max 20
  activity_count: number         // max 40
  content_count: number          // max 40
  total: number
}

// ============================================
// AI Document Types
// ============================================

export interface AISource {
  id: string
  type: string
  title: string
  excerpt: string
  url?: string
  score: number
}

// ============================================
// AI Request / Response Types
// ============================================

export interface AIChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface AIAskRequest {
  query: string
  limit?: number
  include_sources?: boolean
  chat_history?: AIChatMessage[]
  no_cache?: boolean
}

export interface AIAskResponse {
  answer: string
  sources: AISource[]
  query_id: string
  suggested_questions: string[]
  clarification_needed?: boolean
  clarification_options?: string[]
  query_route?: string
  degraded?: boolean
  degraded_stages?: string[]
}

export interface AIFeedbackRequest {
  query_id: string
  score: 1 | 2 | 3 | 4 | 5
  text?: string
}

// ============================================
// Chat Types
// ============================================

export interface ChatSession {
  id: string
  user_id: string
  title: string
  created_at: number
  updated_at: number
}

export interface ChatMessage {
  id: string
  session_id: string
  role: 'user' | 'assistant'
  content: string
  suggested_questions?: string[]
  query_id?: string
  created_at: number
}

// ============================================
// Recommendation Types
// ============================================

export interface Recommendation {
  id: string
  user_id: string
  triggered_by: 'activity' | 'manual'
  status: 'success' | 'failed'
  recommendation: {
    answer: string
    sources: AISource[]
    query: string
  } | null
  created_at: string
}
