import { D1Database } from '@cloudflare/workers-types';

export interface UserMemory {
  id: string;
  user_id: string;
  memory_key: string;
  memory_type: 'preference' | 'behavior' | 'fact';
  content: string;
  updated_at: string;
}

function generateId(): string {
  const array = new Uint8Array(16);
  crypto.getRandomValues(array);
  return Array.from(array)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/** Fetch all memory records for a user, ordered by most recently updated */
export async function getUserMemories(userId: string, db: D1Database): Promise<UserMemory[]> {
  const result = await db
    .prepare(
      `SELECT id, user_id, memory_key, memory_type, content, updated_at
       FROM user_ai_memory
       WHERE user_id = ?
       ORDER BY updated_at DESC`
    )
    .bind(userId)
    .all<UserMemory>();
  return result.results;
}

/** Upsert a memory record by (user_id, memory_key); updates content and updated_at on conflict */
export async function upsertMemory(
  userId: string,
  memoryKey: string,
  memoryType: 'preference' | 'behavior' | 'fact',
  content: string,
  db: D1Database
): Promise<void> {
  const id = generateId();
  const now = new Date().toISOString();
  await db
    .prepare(
      `INSERT INTO user_ai_memory (id, user_id, memory_key, memory_type, content, updated_at)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT (user_id, memory_key) DO UPDATE SET
         memory_type = excluded.memory_type,
         content = excluded.content,
         updated_at = excluded.updated_at`
    )
    .bind(id, userId, memoryKey, memoryType, content, now)
    .run();
}

/** Delete a specific memory record belonging to a user; returns true if a record was deleted */
export async function deleteMemory(
  userId: string,
  memoryId: string,
  db: D1Database
): Promise<boolean> {
  const result = await db
    .prepare(`DELETE FROM user_ai_memory WHERE id = ? AND user_id = ?`)
    .bind(memoryId, userId)
    .run();
  return (result.meta.changes ?? 0) > 0;
}

/** Return formatted memory string for injection into the system prompt; null when no memories exist */
export async function getMemoriesSummary(userId: string, db: D1Database): Promise<string | null> {
  const memories = await getUserMemories(userId, db);
  if (memories.length === 0) return null;

  const lines = memories.map((m) => `${m.memory_key}: ${m.content}`);
  return lines.join('\n');
}
