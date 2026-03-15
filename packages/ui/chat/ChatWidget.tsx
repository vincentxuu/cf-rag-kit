'use client'

import React, {
  useState,
  useRef,
  useEffect,
  useCallback,
} from 'react'
import ReactDOM from 'react-dom'
import {
  MessageCircle,
  X,
  History,
  Trash2,
  ChevronLeft,
  SquarePen,
} from 'lucide-react'
import { cn, formatRelativeTime } from '../lib/utils'
import { MessageList } from './MessageList'
import { MessageInput } from './MessageInput'
import { QuotaIndicator } from './QuotaIndicator'
import type { ChatMessageData } from './MessageList'
import type { AISource, AiQuota, ChatSession, ChatMessage, AIChatMessage, AIAskRequest, AIAskResponse } from '@cf-rag-kit/types'

// ============================================
// Props
// ============================================

export interface ChatWidgetProps {
  /** Base API URL, e.g. "https://api.example.com/api/v1" */
  apiUrl: string
  /** Optional bearer token for authenticated requests */
  token?: string
  /** Widget title */
  title?: string
  /** Subtitle / description shown below title when no quota */
  subtitle?: string
  /** Suggested questions shown on empty state */
  suggestionPool?: string[]
  /** Enable SSE streaming responses */
  enableStreaming?: boolean
  /** Custom empty state content */
  emptyState?: React.ReactNode
  /** Called when user is not authenticated and tries to send */
  onUnauthenticated?: () => void
  /** Whether user is authenticated */
  isAuthenticated?: boolean
  /** Whether to use portal (renders at document.body) */
  usePortal?: boolean
}

// ============================================
// Default suggestion pool
// ============================================

const DEFAULT_SUGGESTIONS = [
  'What can you help me with?',
  'Tell me about your features.',
  'How do I get started?',
]

function getRandomSuggestions(pool: string[], count = 3): string[] {
  return [...pool].sort(() => Math.random() - 0.5).slice(0, count)
}

// ============================================
// API helpers
// ============================================

function buildHeaders(token?: string): HeadersInit {
  const h: HeadersInit = { 'Content-Type': 'application/json' }
  if (token) h['Authorization'] = `Bearer ${token}`
  return h
}

// ============================================
// ChatWidget
// ============================================

export function ChatWidget({
  apiUrl,
  token,
  title = 'AI Assistant',
  subtitle = 'Ask me anything',
  suggestionPool = DEFAULT_SUGGESTIONS,
  enableStreaming = false,
  emptyState,
  onUnauthenticated,
  isAuthenticated = true,
  usePortal = true,
}: ChatWidgetProps) {
  const [isOpen, setIsOpen] = useState(false)
  const [mounted, setMounted] = useState(false)
  const [messages, setMessages] = useState<ChatMessageData[]>([])
  const [input, setInput] = useState('')
  const [currentSessionId, setCurrentSessionId] = useState<string | null>(null)
  const sessionIdRef = useRef<string | null>(null)
  const [displaySuggestions, setDisplaySuggestions] = useState<string[]>([])
  const [showHistory, setShowHistory] = useState(false)
  const [sessions, setSessions] = useState<ChatSession[]>([])
  const [showConfirmClear, setShowConfirmClear] = useState(false)
  const [quota, setQuota] = useState<AiQuota | null>(null)
  const [isPending, setIsPending] = useState(false)
  const [isStreaming, setIsStreaming] = useState(false)
  const [isRegenerating, setIsRegenerating] = useState(false)
  const isRegeneratingRef = useRef(false)
  const abortControllerRef = useRef<AbortController | null>(null)
  const tokenQueueRef = useRef<string[]>([])
  const drainTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const messagesEndRef = useRef<HTMLDivElement>(null)
  const [suggestedQuestions, setSuggestedQuestions] = useState<string[]>([])

  const updateSessionId = useCallback((id: string | null) => {
    sessionIdRef.current = id
    setCurrentSessionId(id)
  }, [])

  useEffect(() => { setMounted(true) }, [])

  // Open: load suggestions, session, quota
  useEffect(() => {
    if (!isOpen) return
    setDisplaySuggestions(getRandomSuggestions(suggestionPool))

    // Fetch quota
    fetch(`${apiUrl}/ai/quota`, { headers: buildHeaders(token) })
      .then((r) => r.ok ? r.json() : null)
      .then((d) => d?.data && setQuota(d.data))
      .catch(() => {})

    if (isAuthenticated && !sessionIdRef.current) {
      fetch(`${apiUrl}/ai/sessions`, { headers: buildHeaders(token) })
        .then((r) => r.ok ? r.json() : null)
        .then((d) => {
          const list: ChatSession[] = d?.data ?? []
          if (list.length > 0) {
            const latest = list[0]
            updateSessionId(latest.id)
            fetch(`${apiUrl}/ai/sessions/${latest.id}/messages`, { headers: buildHeaders(token) })
              .then((r) => r.ok ? r.json() : null)
              .then((d) => {
                const msgs: ChatMessage[] = d?.data ?? []
                setMessages((prev) => prev.length > 0 ? prev : msgs.map((m) => ({
                  id: m.id,
                  role: m.role,
                  content: m.content,
                  queryId: m.query_id,
                  suggestedQuestions: m.suggested_questions
                    ? (typeof m.suggested_questions === 'string'
                      ? JSON.parse(m.suggested_questions as string)
                      : m.suggested_questions)
                    : undefined,
                })))
              })
              .catch(() => {})
          } else {
            fetch(`${apiUrl}/ai/sessions`, { method: 'POST', headers: buildHeaders(token) })
              .then((r) => r.ok ? r.json() : null)
              .then((d) => d?.data?.id && updateSessionId(d.data.id))
              .catch(() => {})
          }
        })
        .catch(() => {})
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen])

  // Scroll to bottom on new messages
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages, isPending, isStreaming, suggestedQuestions])

  // Escape key
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && isOpen) {
        if (showHistory) setShowHistory(false)
        else setIsOpen(false)
      }
    }
    document.addEventListener('keydown', handleKeyDown)
    return () => document.removeEventListener('keydown', handleKeyDown)
  }, [isOpen, showHistory])

  const persistMessage = useCallback(async (
    role: 'user' | 'assistant',
    content: string,
    extra?: { suggested_questions?: string[]; query_id?: string }
  ) => {
    const sid = sessionIdRef.current
    if (!sid) return
    try {
      await fetch(`${apiUrl}/ai/sessions/${sid}/messages`, {
        method: 'POST',
        headers: buildHeaders(token),
        body: JSON.stringify({ role, content, ...extra }),
      })
    } catch { /* silent */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSubmit = useCallback(async (query: string) => {
    const trimmed = query.trim()
    if (!trimmed || isPending || isStreaming) return

    if (!isAuthenticated) {
      onUnauthenticated?.()
      return
    }

    setSuggestedQuestions([])
    const userMsg: ChatMessageData = { id: crypto.randomUUID(), role: 'user', content: trimmed }
    setMessages((prev) => [...prev, userMsg])
    setInput('')

    persistMessage('user', trimmed)

    const chatHistory: AIChatMessage[] = messages.slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }))

    const requestBody: AIAskRequest = {
      query: trimmed,
      include_sources: true,
      chat_history: chatHistory.length > 0 ? chatHistory : undefined,
    }

    if (enableStreaming) {
      const abortController = new AbortController()
      abortControllerRef.current = abortController
      const streamingMsgId = crypto.randomUUID()
      setMessages((prev) => [...prev, { id: streamingMsgId, role: 'assistant', content: '' }])
      setIsStreaming(true)
      tokenQueueRef.current = []

      let isDone = false
      let pendingDone: AIAskResponse | null = null

      const finalizeDone = (doneEvent: AIAskResponse) => {
        setIsStreaming(false)
        abortControllerRef.current = null
        setMessages((prev) => prev.map((m) =>
          m.id === streamingMsgId
            ? { ...m, ...(doneEvent.answer ? { content: doneEvent.answer } : {}), sources: doneEvent.sources, queryId: doneEvent.query_id }
            : m
        ))
        setSuggestedQuestions(doneEvent.suggested_questions ?? [])
        setMessages((prev) => {
          const msg = prev.find((m) => m.id === streamingMsgId)
          if (msg) {
            persistMessage('assistant', msg.content, {
              suggested_questions: doneEvent.suggested_questions,
              query_id: doneEvent.query_id,
            })
          }
          return prev
        })
      }

      const drainQueue = () => {
        const t = tokenQueueRef.current.shift()
        if (t !== undefined) {
          setMessages((prev) => prev.map((m) =>
            m.id === streamingMsgId ? { ...m, content: m.content + t } : m
          ))
          drainTimerRef.current = setTimeout(drainQueue, 25)
        } else {
          drainTimerRef.current = null
          if (isDone && pendingDone) finalizeDone(pendingDone)
        }
      }

      try {
        const res = await fetch(`${apiUrl}/ai/ask?stream=true`, {
          method: 'POST',
          headers: buildHeaders(token),
          body: JSON.stringify(requestBody),
          signal: abortController.signal,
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
            if (!line.startsWith('data: ')) continue
            try {
              const event = JSON.parse(line.slice(6)) as Record<string, unknown>
              if (event.type === 'token' && typeof event.token === 'string') {
                tokenQueueRef.current.push(event.token)
                if (!drainTimerRef.current) drainTimerRef.current = setTimeout(drainQueue, 0)
              } else if (event.type === 'done') {
                isDone = true
                pendingDone = event as unknown as AIAskResponse
                if (!drainTimerRef.current && tokenQueueRef.current.length === 0) finalizeDone(pendingDone)
              }
            } catch { /* skip malformed */ }
          }
        }
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setIsStreaming(false)
          setMessages((prev) => prev.map((m) =>
            m.id === streamingMsgId
              ? { ...m, content: m.content ? m.content + '\n\nGeneration interrupted — please try again.' : 'An error occurred. Please try again.' }
              : m
          ))
        }
      }
    } else {
      // Non-streaming
      setIsPending(true)
      try {
        const res = await fetch(`${apiUrl}/ai/ask`, {
          method: 'POST',
          headers: buildHeaders(token),
          body: JSON.stringify(requestBody),
        })

        if (!res.ok) {
          if (res.status === 429) {
            const errData = await res.json().catch(() => ({})) as { data?: { daily_limit?: number; daily_used?: number } }
            const limit = errData?.data?.daily_limit ?? 2
            const used = errData?.data?.daily_used ?? limit
            setMessages((prev) => [...prev, {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: `Daily AI quota reached (${used}/${limit} queries). Quota resets at midnight UTC.`,
            }])
          } else {
            setMessages((prev) => [...prev, {
              id: crypto.randomUUID(),
              role: 'assistant',
              content: 'Sorry, the AI service is temporarily unavailable. Please try again later.',
            }])
          }
          return
        }

        const data = await res.json() as { data: AIAskResponse }
        const assistantMsg: ChatMessageData = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: data.data.answer,
          sources: data.data.sources,
          queryId: data.data.query_id,
        }
        setMessages((prev) => [...prev, assistantMsg])
        setSuggestedQuestions(data.data.suggested_questions ?? [])
        persistMessage('assistant', data.data.answer, {
          suggested_questions: data.data.suggested_questions,
          query_id: data.data.query_id,
        })
      } finally {
        setIsPending(false)
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPending, isStreaming, messages, isAuthenticated])

  const handleRegenerate = useCallback(async () => {
    if (isPending || isRegeneratingRef.current) return
    isRegeneratingRef.current = true
    const lastUserMsg = [...messages].reverse().find((m) => m.role === 'user')
    if (!lastUserMsg) { isRegeneratingRef.current = false; return }
    setMessages((prev) => prev.slice(0, -1))
    setSuggestedQuestions([])
    setIsRegenerating(true)

    const regenHistory: AIChatMessage[] = messages.slice(0, -1).slice(-6).map((m) => ({
      role: m.role,
      content: m.content,
    }))

    try {
      const res = await fetch(`${apiUrl}/ai/ask`, {
        method: 'POST',
        headers: buildHeaders(token),
        body: JSON.stringify({
          query: lastUserMsg.content,
          include_sources: true,
          no_cache: true,
          chat_history: regenHistory.length > 0 ? regenHistory : undefined,
        }),
      })
      if (res.ok) {
        const data = await res.json() as { data: AIAskResponse }
        const assistantMsg: ChatMessageData = {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: data.data.answer,
          sources: data.data.sources,
          queryId: data.data.query_id,
        }
        setMessages((prev) => [...prev, assistantMsg])
        setSuggestedQuestions(data.data.suggested_questions ?? [])
      } else {
        setMessages((prev) => [...prev, {
          id: crypto.randomUUID(),
          role: 'assistant',
          content: 'Regeneration failed — please try again.',
        }])
      }
    } finally {
      isRegeneratingRef.current = false
      setIsRegenerating(false)
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isPending, isRegenerating, messages])

  const handleClear = useCallback(async () => {
    const sid = sessionIdRef.current
    if (sid) {
      try {
        await fetch(`${apiUrl}/ai/sessions/${sid}`, { method: 'DELETE', headers: buildHeaders(token) })
      } catch { /* silent */ }
    }
    setMessages([])
    setSuggestedQuestions([])
    setShowConfirmClear(false)
    updateSessionId(null)
    if (isAuthenticated) {
      try {
        const res = await fetch(`${apiUrl}/ai/sessions`, { method: 'POST', headers: buildHeaders(token) })
        const d = await res.json() as { data?: { id: string } }
        if (d?.data?.id) updateSessionId(d.data.id)
      } catch { /* silent */ }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAuthenticated, updateSessionId])

  const handleNewChat = useCallback(async () => {
    setMessages([])
    setSuggestedQuestions([])
    updateSessionId(null)
    try {
      const res = await fetch(`${apiUrl}/ai/sessions`, { method: 'POST', headers: buildHeaders(token) })
      const d = await res.json() as { data?: { id: string } }
      if (d?.data?.id) updateSessionId(d.data.id)
    } catch { /* silent */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updateSessionId])

  const handleOpenHistory = useCallback(async () => {
    try {
      const res = await fetch(`${apiUrl}/ai/sessions`, { headers: buildHeaders(token) })
      const d = await res.json() as { data?: ChatSession[] }
      setSessions(d?.data ?? [])
    } catch { /* silent */ }
    setShowHistory(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const handleSwitchSession = useCallback(async (sessionId: string) => {
    try {
      const res = await fetch(`${apiUrl}/ai/sessions/${sessionId}/messages`, { headers: buildHeaders(token) })
      const d = await res.json() as { data?: ChatMessage[] }
      updateSessionId(sessionId)
      setMessages((d?.data ?? []).map((m) => ({
        id: m.id,
        role: m.role,
        content: m.content,
        queryId: m.query_id,
      })))
      setSuggestedQuestions([])
      setShowHistory(false)
    } catch { /* silent */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [updateSessionId])

  const handleStop = useCallback(() => {
    abortControllerRef.current?.abort()
    tokenQueueRef.current = []
    if (drainTimerRef.current) {
      clearTimeout(drainTimerRef.current)
      drainTimerRef.current = null
    }
    setIsStreaming(false)
    setMessages((prev) => {
      const last = prev[prev.length - 1]
      if (last?.role === 'assistant') {
        return prev.map((m, i) =>
          i === prev.length - 1 ? { ...m, content: m.content + ' (stopped)' } : m
        )
      }
      return prev
    })
  }, [])

  const handleFeedback = useCallback(async (queryId: string, score: 1 | 5) => {
    try {
      await fetch(`${apiUrl}/ai/feedback`, {
        method: 'POST',
        headers: buildHeaders(token),
        body: JSON.stringify({ query_id: queryId, score }),
      })
    } catch { /* silent */ }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const widget = (
    <>
      {/* Floating trigger button */}
      <button
        type="button"
        onClick={() => setIsOpen(true)}
        className={cn(
          'fixed bottom-6 right-6 z-[20000] flex h-14 w-14 items-center justify-center rounded-full pointer-events-auto',
          'bg-primary text-primary-foreground shadow-lg',
          'hover:bg-primary/90 hover:scale-105 transition-all',
          isOpen && 'hidden'
        )}
        aria-label="Open AI Assistant"
        aria-haspopup="dialog"
      >
        <MessageCircle className="h-6 w-6" />
      </button>

      {/* Chat window */}
      {isOpen && (
        <div
          role="dialog"
          aria-label={title}
          aria-modal="true"
          className={cn(
            'fixed z-[20000] flex flex-col bg-background shadow-2xl pointer-events-auto',
            'md:top-auto md:left-auto md:bottom-6 md:right-6 md:rounded-2xl md:border md:border-border',
            'md:h-[600px] md:max-h-[calc(100vh-5rem)] md:w-[400px]',
            'inset-0'
          )}
        >
          {/* Header */}
          <div className="flex shrink-0 items-center justify-between border-b border-border px-4 py-3">
            <div>
              <h2 className="text-sm font-semibold">{title}</h2>
              {quota ? (
                <QuotaIndicator quota={quota} className="mt-0.5" />
              ) : (
                <p className="text-xs text-muted-foreground">{subtitle}</p>
              )}
            </div>
            <div className="flex items-center gap-1">
              {isAuthenticated && !showHistory && (
                <>
                  {messages.length > 0 && (
                    showConfirmClear ? (
                      <div className="flex items-center gap-1">
                        <span className="text-xs text-muted-foreground">Clear chat?</span>
                        <button
                          type="button"
                          onClick={handleClear}
                          className="rounded px-1.5 py-0.5 text-xs text-destructive hover:bg-destructive/10 transition-colors"
                        >
                          Yes
                        </button>
                        <button
                          type="button"
                          onClick={() => setShowConfirmClear(false)}
                          className="rounded px-1.5 py-0.5 text-xs text-muted-foreground hover:bg-muted transition-colors"
                        >
                          No
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setShowConfirmClear(true)}
                        className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                        aria-label="Clear conversation"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    )
                  )}
                  <button
                    type="button"
                    onClick={handleNewChat}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label="New conversation"
                  >
                    <SquarePen className="h-4 w-4" />
                  </button>
                  <button
                    type="button"
                    onClick={handleOpenHistory}
                    className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label="Chat history"
                  >
                    <History className="h-4 w-4" />
                  </button>
                </>
              )}
              {showHistory && (
                <button
                  type="button"
                  onClick={() => setShowHistory(false)}
                  className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                  aria-label="Back to conversation"
                >
                  <ChevronLeft className="h-4 w-4" />
                </button>
              )}
              <button
                type="button"
                onClick={() => { setIsOpen(false); setShowHistory(false); setShowConfirmClear(false) }}
                className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                aria-label="Close AI Assistant"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* History panel */}
          {showHistory ? (
            <div className="flex-1 overflow-y-auto p-3 space-y-1">
              <p className="text-xs text-muted-foreground px-1 pb-1">Recent conversations</p>
              {sessions.length === 0 ? (
                <p className="text-sm text-muted-foreground text-center py-8">No conversation history</p>
              ) : (
                sessions.map((session) => (
                  <button
                    key={session.id}
                    type="button"
                    onClick={() => handleSwitchSession(session.id)}
                    className={cn(
                      'w-full rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-muted',
                      session.id === currentSessionId && 'bg-muted'
                    )}
                  >
                    <p className="text-sm font-medium truncate">{session.title}</p>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {formatRelativeTime(session.updated_at)}
                    </p>
                  </button>
                ))
              )}
            </div>
          ) : (
            <>
              {/* Message area */}
              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                <MessageList
                  messages={messages}
                  isPending={isPending}
                  isStreaming={isStreaming}
                  suggestedQuestions={suggestedQuestions}
                  onSuggestedQuestion={(q) => { setSuggestedQuestions([]); handleSubmit(q) }}
                  onRegenerate={handleRegenerate}
                  isRegenerating={isRegenerating}
                  onFeedback={handleFeedback}
                  messagesEndRef={messagesEndRef}
                  emptyState={emptyState ?? (
                    <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
                      <p className="text-sm text-muted-foreground px-4">Ask me anything...</p>
                      <div className="w-full space-y-2">
                        {displaySuggestions.map((suggestion) => (
                          <button
                            type="button"
                            key={suggestion}
                            onClick={() => handleSubmit(suggestion)}
                            className="w-full rounded-lg border border-border px-3 py-2 text-left text-sm hover:bg-muted transition-colors"
                          >
                            {suggestion}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                />
              </div>

              {/* Input area */}
              <MessageInput
                value={input}
                onChange={setInput}
                onSubmit={handleSubmit}
                onStop={handleStop}
                isStreaming={isStreaming}
                isPending={isPending}
                placeholder="Ask me anything... (Enter to send)"
              />
            </>
          )}
        </div>
      )}
    </>
  )

  if (!mounted) return null

  if (usePortal && typeof document !== 'undefined') {
    return ReactDOM.createPortal(widget, document.body)
  }

  return widget
}
