import type { AIAskRequest, AIAskResponse, AISource, AiQuota, ChatSession, ChatMessage } from '@cf-rag-kit/types'

const getBaseUrl = () =>
  (typeof process !== 'undefined' && process.env?.NEXT_PUBLIC_API_URL) ??
  'http://localhost:8787/api/v1'

function buildHeaders(token?: string): HeadersInit {
  const headers: HeadersInit = { 'Content-Type': 'application/json' }
  if (token) headers['Authorization'] = `Bearer ${token}`
  return headers
}

// Export for testing
export function parseSSELine(line: string): Record<string, unknown> | null {
  if (!line.startsWith('data: ')) return null
  try {
    return JSON.parse(line.slice(6))
  } catch {
    return null
  }
}

export async function askAI(request: AIAskRequest, token?: string): Promise<AIAskResponse> {
  const res = await fetch(`${getBaseUrl()}/ai/ask`, {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify(request),
  })
  if (!res.ok) throw new Error(`askAI failed: ${res.status}`)
  return res.json()
}

export async function askAIStream(
  request: AIAskRequest,
  onToken: (token: string) => void,
  onDone: (response: AIAskResponse) => void,
  onError: (error: Error) => void,
  token?: string
): Promise<void> {
  try {
    const res = await fetch(`${getBaseUrl()}/ai/ask?stream=true`, {
      method: 'POST',
      headers: buildHeaders(token),
      body: JSON.stringify(request),
    })
    if (!res.ok || !res.body) throw new Error(`Stream failed: ${res.status}`)

    const reader = res.body.getReader()
    const decoder = new TextDecoder()
    let buffer = ''

    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      buffer += decoder.decode(value, { stream: true })
      const lines = buffer.split('\n')
      buffer = lines.pop() ?? ''

      for (const line of lines) {
        const event = parseSSELine(line)
        if (!event) continue
        // Backend emits { type: 'token', token: '<chunk>' } — field is 'token' not 'content'
        if (event.type === 'token' && typeof event.token === 'string') {
          onToken(event.token)
        } else if (event.type === 'done') {
          onDone(event as unknown as AIAskResponse)
        } else if (event.type === 'error') {
          onError(new Error(String(event.message ?? 'Stream error')))
        }
      }
    }
  } catch (err) {
    onError(err instanceof Error ? err : new Error(String(err)))
  }
}

export async function searchAI(query: string, token?: string): Promise<{ results: AISource[]; count: number }> {
  const res = await fetch(`${getBaseUrl()}/ai/search?q=${encodeURIComponent(query)}`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`searchAI failed: ${res.status}`)
  return res.json()
}

export async function getMyQuota(token?: string): Promise<AiQuota> {
  const res = await fetch(`${getBaseUrl()}/ai/quota/me`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getMyQuota failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function submitFeedback(logId: string, score: number, text?: string, token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/ai/feedback`, {
    method: 'POST',
    headers: buildHeaders(token),
    body: JSON.stringify({ query_id: logId, score, text }),
  })
  if (!res.ok) throw new Error(`submitFeedback failed: ${res.status}`)
}

export async function createChatSession(token?: string): Promise<ChatSession> {
  const res = await fetch(`${getBaseUrl()}/ai/sessions`, {
    method: 'POST',
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`createChatSession failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getChatSessions(token?: string): Promise<ChatSession[]> {
  const res = await fetch(`${getBaseUrl()}/ai/sessions`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getChatSessions failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function getChatMessages(sessionId: string, token?: string): Promise<ChatMessage[]> {
  const res = await fetch(`${getBaseUrl()}/ai/sessions/${sessionId}/messages`, {
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`getChatMessages failed: ${res.status}`)
  const data = await res.json()
  return data.data ?? data
}

export async function deleteChatSession(sessionId: string, token?: string): Promise<void> {
  const res = await fetch(`${getBaseUrl()}/ai/sessions/${sessionId}`, {
    method: 'DELETE',
    headers: buildHeaders(token),
  })
  if (!res.ok) throw new Error(`deleteChatSession failed: ${res.status}`)
}
