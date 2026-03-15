// ============================================================
// Cloudflare Workers bindings — SINGLE source of truth for Env
// ============================================================
export type Env = {
  DB: D1Database
  CACHE: KVNamespace
  VECTORIZE: VectorizeIndex
  AI: Ai
  JWT_SECRET: string
  JWT_ISSUER?: string
  AI_GATEWAY_SLUG?: string
  ENVIRONMENT: string
}

// ============================================================
// JWT
// ============================================================

/**
 * Decoded JWT payload. `sub` holds the user ID per the JWT standard.
 * All middleware and services must use `payload.sub` (not `payload.id`).
 */
export interface JwtPayload {
  sub: string            // User ID — JWT standard "subject" claim
  email: string
  role: 'admin' | 'user'
  iat: number
  exp: number
}

// ============================================================
// AI Document Types (generified — no domain-specific fields)
// ============================================================

export interface AIDocument {
  id: string
  type: string           // e.g. 'article' | 'page' | 'media' — configure per project
  source_id: string
  text: string
  metadata: string | null  // JSON string
  embedding_id: string | null
  created_at: string
  updated_at: string
}

export interface AIDocumentMetadata {
  title?: string
  category?: string
  tags?: string[]
  popularity_score?: number
  date?: string
  // Add domain-specific fields here as needed
}

// ============================================================
// AI Source (returned alongside answers)
// ============================================================

export interface AISource {
  id: string
  type: string
  title: string
  excerpt: string
  url?: string
  score: number
}

// ============================================================
// Parsed Query (query-classifier output)
// ============================================================

export interface ParsedQuery {
  tool:
    | 'search_documents'
    | 'search_collections'
    | 'search_media'
    | 'general_knowledge'
    | 'search_sql'
    | 'hybrid'
    | 'multi_tool'
  query_type?:
    | 'simple'
    | 'complex'
    | 'general-knowledge'
    | 'sql'
    | 'hybrid'
    | 'clarification-needed'
  params: {
    category?: string
    tags?: string[]
    date_from?: string
    date_to?: string
    collection_name?: string
  }
  template?: string
  clarification_type?: 'intent' | 'missing-context'
  confidence: number
  alternative?: string
  retrieval_method?: 'vector' | 'bm25' | 'hybrid'
  multi_tool?: {
    steps: Array<{
      tool: string
      purpose: string
      query?: string
      params?: Record<string, unknown>
    }>
    execution_mode?: 'parallel' | 'sequential'
  }
}

// ============================================================
// Request / Response shapes
// ============================================================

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

export interface AISearchRequest {
  query: string
  type?: string                // document type filter — configure per project
  limit?: number
  filters?: {
    collection_id?: string
    category?: string
    score_min?: number
    score_max?: number
  }
}

export interface AIFeedbackRequest {
  query_id: string
  score: 1 | 2 | 3 | 4 | 5
  text?: string
}

export interface ApiResponse<T> {
  success: boolean
  data?: T
  error?: string
  message?: string
}

export interface PaginatedResponse<T> {
  success: boolean
  data: T[]
  pagination: {
    page: number
    limit: number
    total: number
    total_pages: number
  }
}
