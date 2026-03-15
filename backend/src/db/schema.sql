-- cf-rag-kit Database Schema
-- ============================================================
-- Generified Cloudflare RAG template schema.
-- Extracted from NobodyClimb and cleaned of all domain-specific
-- (climbing) tables. Covers: users, AI documents, query logs,
-- prompts, config, flagged responses, quota/rank, chat, memory,
-- and recommendations.
-- ============================================================

-- 1. users (minimal — required by auth middleware + FK target)
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,
  email TEXT UNIQUE NOT NULL,
  role TEXT DEFAULT 'user' CHECK (role IN ('user', 'admin')),
  last_active_at TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

-- 2. ai_documents
CREATE TABLE IF NOT EXISTS ai_documents (
  id TEXT PRIMARY KEY,
  type TEXT NOT NULL,               -- document type (e.g. 'article', 'page', 'media')
  source_id TEXT NOT NULL,          -- source entity ID
  text TEXT NOT NULL,               -- full text for LLM context
  metadata TEXT,                    -- JSON: tags, category, popularity_score, etc.
  embedding_id TEXT,                -- Vectorize vector ID
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_documents_type ON ai_documents(type);
CREATE INDEX IF NOT EXISTS idx_ai_documents_source ON ai_documents(type, source_id);
CREATE INDEX IF NOT EXISTS idx_ai_documents_embedding ON ai_documents(embedding_id);

-- 3. ai_query_logs (consolidated from NobodyClimb migrations 0046, 0049, 0050, 0052, 0061)
CREATE TABLE IF NOT EXISTS ai_query_logs (
  -- Base columns (0046)
  id TEXT PRIMARY KEY,
  user_id TEXT,
  query TEXT NOT NULL,
  response TEXT,
  sources TEXT,                     -- JSON array of source references
  latency_ms INTEGER,
  token_count INTEGER,
  feedback_score INTEGER,
  feedback_text TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  -- Guardrails (0049)
  is_high_consumption INTEGER NOT NULL DEFAULT 0,
  -- Adaptive RAG (0050)
  query_type TEXT,
  model_used TEXT,
  retrieval_score REAL,
  self_reflection_triggered INTEGER DEFAULT 0,
  -- Quality assessment (0052)
  groundedness_score REAL,
  auto_score INTEGER,
  embedding_ms INTEGER,
  retrieval_ms INTEGER,
  generation_ms INTEGER,
  -- Pipeline trace (0061)
  pipeline_trace TEXT,              -- JSON: full pipeline execution trace
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_user_id ON ai_query_logs(user_id);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_created_at ON ai_query_logs(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_query_logs_feedback_score ON ai_query_logs(feedback_score);

-- 4. ai_prompts
CREATE TABLE IF NOT EXISTS ai_prompts (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 1,
  content TEXT NOT NULL,
  variables TEXT,                   -- JSON array of variable names
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'production')),
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_ai_prompts_name ON ai_prompts(name);
CREATE INDEX IF NOT EXISTS idx_ai_prompts_status ON ai_prompts(name, status);

-- 5. ai_config (key-value store)
CREATE TABLE IF NOT EXISTS ai_config (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO ai_config (key, value) VALUES
  ('cache_ttl',              '3600'),
  ('max_results',            '5'),
  ('min_score',              '0.5'),
  ('llm_model',              '@cf/google/gemma-3-12b-it'),
  ('embedding_model',        '@cf/baai/bge-m3'),
  ('simple_model',           '@cf/meta/llama-3.1-8b-instruct'),
  ('lightweight_model',      '@cf/meta/llama-3.1-8b-instruct'),
  ('max_tokens_generation',  '800'),
  ('max_tokens_gk',          '600'),
  ('merge_top_k',            '10');

-- 6. ai_flagged_responses
CREATE TABLE IF NOT EXISTS ai_flagged_responses (
  id TEXT PRIMARY KEY,
  query_log_id TEXT NOT NULL,
  flag_reason TEXT NOT NULL,        -- 'low_groundedness' | 'low_feedback' | 'score_discrepancy'
  is_reviewed INTEGER NOT NULL DEFAULT 0,
  created_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (query_log_id) REFERENCES ai_query_logs(id) ON DELETE CASCADE,
  UNIQUE (query_log_id, flag_reason)
);
CREATE INDEX IF NOT EXISTS idx_ai_flagged_reviewed ON ai_flagged_responses(is_reviewed);
CREATE INDEX IF NOT EXISTS idx_ai_flagged_reason ON ai_flagged_responses(flag_reason);
CREATE INDEX IF NOT EXISTS idx_ai_flagged_created ON ai_flagged_responses(created_at);

-- 7. quota_tiers (generic — replaces climbing-specific climber_ranks)
CREATE TABLE IF NOT EXISTS quota_tiers (
  id TEXT PRIMARY KEY,              -- free, starter, pro, enterprise
  display_name TEXT NOT NULL,
  min_score INTEGER NOT NULL DEFAULT 0,
  daily_ai_limit INTEGER NOT NULL,
  daily_token_limit INTEGER NOT NULL,
  color TEXT NOT NULL,
  description TEXT,
  created_at TEXT DEFAULT (datetime('now'))
);

INSERT OR IGNORE INTO quota_tiers (id, display_name, min_score, daily_ai_limit, daily_token_limit, color, description) VALUES
  ('free',       'Free',       0,   2,  5000,  'stone',  'Get started with the basics'),
  ('starter',    'Starter',    20,  6,  15000, 'slate',  'Ready for more'),
  ('pro',        'Pro',        70,  12, 30000, 'amber',  'Power user access'),
  ('enterprise', 'Enterprise', 100, 24, 60000, 'indigo', 'Unlimited potential');

-- 8. user_ranks
CREATE TABLE IF NOT EXISTS user_ranks (
  user_id TEXT PRIMARY KEY,
  score INTEGER NOT NULL DEFAULT 0,
  rank_id TEXT NOT NULL DEFAULT 'free',
  daily_ai_used INTEGER NOT NULL DEFAULT 0,
  daily_ai_limit INTEGER NOT NULL DEFAULT 2,
  daily_token_used INTEGER NOT NULL DEFAULT 0,
  daily_token_limit INTEGER NOT NULL DEFAULT 5000,
  last_reset_date TEXT DEFAULT (date('now')),
  last_score_calculated_at TEXT DEFAULT (datetime('now')),
  rank_override_id TEXT,
  created_at TEXT DEFAULT (datetime('now')),
  updated_at TEXT DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (rank_id) REFERENCES quota_tiers(id),
  FOREIGN KEY (rank_override_id) REFERENCES quota_tiers(id)
);
CREATE INDEX IF NOT EXISTS idx_user_ranks_rank ON user_ranks(rank_id);
CREATE INDEX IF NOT EXISTS idx_user_ranks_score ON user_ranks(score DESC);
CREATE INDEX IF NOT EXISTS idx_user_ranks_reset ON user_ranks(last_reset_date);

-- 9. chat_sessions
CREATE TABLE IF NOT EXISTS chat_sessions (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_id ON chat_sessions(user_id, updated_at DESC);

-- 10. chat_messages
CREATE TABLE IF NOT EXISTS chat_messages (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  role TEXT NOT NULL CHECK(role IN ('user', 'assistant')),
  content TEXT NOT NULL,
  suggested_questions TEXT,
  query_id TEXT,
  created_at INTEGER NOT NULL,
  FOREIGN KEY (session_id) REFERENCES chat_sessions(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_chat_messages_session_id ON chat_messages(session_id, created_at ASC);

-- 11. user_ai_memory
CREATE TABLE IF NOT EXISTS user_ai_memory (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  memory_key TEXT NOT NULL,
  memory_type TEXT NOT NULL CHECK (memory_type IN ('preference', 'behavior', 'fact')),
  content TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE UNIQUE INDEX IF NOT EXISTS idx_user_ai_memory_user_key ON user_ai_memory(user_id, memory_key);
CREATE INDEX IF NOT EXISTS idx_user_ai_memory_user_id ON user_ai_memory(user_id, updated_at DESC);

-- 12. user_recommendations
CREATE TABLE IF NOT EXISTS user_recommendations (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  triggered_by TEXT NOT NULL CHECK(triggered_by IN ('activity', 'manual')),
  status TEXT NOT NULL DEFAULT 'success' CHECK(status IN ('success', 'failed')),
  recommendation TEXT,              -- JSON: { answer, sources, query, context }
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
);
CREATE INDEX IF NOT EXISTS idx_user_recommendations_user_id ON user_recommendations(user_id, created_at DESC);

-- 13. pipeline_steps
CREATE TABLE IF NOT EXISTS pipeline_steps (
  id TEXT PRIMARY KEY,              -- step ID like 'semantic-cache', 'hyde', etc.
  enabled INTEGER NOT NULL DEFAULT 1,
  priority INTEGER NOT NULL DEFAULT 0,
  config TEXT,                      -- JSON: step-specific configuration
  updated_at TEXT DEFAULT (datetime('now'))
);
