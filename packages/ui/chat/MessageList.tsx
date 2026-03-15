'use client'

import React, { useState } from 'react'
import {
  ThumbsUp,
  ThumbsDown,
  Copy,
  Check,
  RefreshCw,
  ExternalLink,
  Loader2,
} from 'lucide-react'
import { cn } from '../lib/utils'
import type { AISource } from '@cf-rag-kit/types'

// ============================================
// ChatMessageData type
// ============================================

export interface ChatMessageData {
  id: string
  role: 'user' | 'assistant'
  content: string
  sources?: AISource[]
  queryId?: string
}

// ============================================
// Markdown renderer (minimal, hand-written)
// ============================================

function MarkdownContent({ text }: { text: string }) {
  const lines = text.split('\n')
  const elements: React.ReactNode[] = []
  let listItems: string[] = []
  let codeLines: string[] = []
  let codeLang = ''
  let inCode = false
  let tableRows: string[][] = []
  let inTable = false

  const flushList = (key: string) => {
    if (listItems.length === 0) return
    elements.push(
      <ul key={key} className="my-1 space-y-0.5 pl-4 list-disc">
        {listItems.map((item, i) => <li key={i}>{renderInline(item)}</li>)}
      </ul>
    )
    listItems = []
  }

  const flushTable = (key: string) => {
    if (tableRows.length === 0) return
    const [headerRow, , ...bodyRows] = tableRows
    elements.push(
      <div key={key} className="overflow-x-auto my-1.5">
        <table className="w-full text-xs border-collapse">
          <thead>
            <tr>
              {(headerRow ?? []).map((cell, i) => (
                <th key={i} className="border border-gray-200 px-2 py-1 bg-gray-50 text-left font-semibold">
                  {renderInline(cell.trim())}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {bodyRows.map((row, ri) => (
              <tr key={ri} className="even:bg-gray-50/50">
                {row.map((cell, ci) => (
                  <td key={ci} className="border border-gray-200 px-2 py-1">{renderInline(cell.trim())}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    )
    tableRows = []
    inTable = false
  }

  const renderInline = (line: string): React.ReactNode => {
    const parts = line.split(/(`[^`]+`|\[[^\]]+\]\([^)]+\)|\*\*[^*\n]+\*\*|\*[^*\n]+\*|https?:\/\/[^\s]+)/g)
    return parts.map((part, i) => {
      if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
        return <code key={i} className="rounded bg-gray-100 px-1 py-0.5 text-xs font-mono">{part.slice(1, -1)}</code>
      }
      if (part.startsWith('[')) {
        const m = part.match(/^\[([^\]]+)\]\(([^)]+)\)$/)
        if (m) {
          return (
            <a key={i} href={m[2]} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-blue-600 underline underline-offset-2 hover:opacity-80">
              <ExternalLink className="h-3 w-3 shrink-0" />
              {m[1]}
            </a>
          )
        }
      }
      if (part.startsWith('**') && part.endsWith('**')) {
        return <strong key={i}>{renderInline(part.slice(2, -2))}</strong>
      }
      if (part.startsWith('*') && part.endsWith('*') && part.length > 2) {
        return <em key={i}>{renderInline(part.slice(1, -1))}</em>
      }
      if (part.startsWith('http://') || part.startsWith('https://')) {
        return (
          <a key={i} href={part} target="_blank" rel="noopener noreferrer"
            className="text-blue-600 underline break-all hover:opacity-80">
            {part}
          </a>
        )
      }
      return part
    })
  }

  lines.forEach((line, i) => {
    const trimmed = line.trim()

    if (trimmed.startsWith('```')) {
      if (!inCode) {
        flushList(`list-${i}`)
        flushTable(`table-${i}`)
        codeLang = trimmed.slice(3).trim()
        codeLines = []
        inCode = true
      } else {
        elements.push(
          <div key={`code-${i}`} className="my-1.5 rounded-lg overflow-hidden border border-gray-200">
            {codeLang && (
              <div className="bg-gray-100 px-3 py-1 text-xs text-gray-400 font-mono border-b border-gray-200">{codeLang}</div>
            )}
            <pre className="bg-gray-50 p-3 text-xs font-mono overflow-x-auto">
              <code>{codeLines.join('\n')}</code>
            </pre>
          </div>
        )
        inCode = false
        codeLang = ''
        codeLines = []
      }
      return
    }

    if (inCode) { codeLines.push(line); return }

    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      flushList(`list-${i}`)
      inTable = true
      tableRows.push(trimmed.slice(1, -1).split('|'))
      return
    }

    if (inTable) flushTable(`table-${i}`)

    const headingMatch = trimmed.match(/^(#{1,3})\s+(.+)/)
    if (headingMatch) {
      flushList(`list-${i}`)
      const level = headingMatch[1].length
      const className = level === 1
        ? 'font-bold text-sm mt-2 mb-0.5'
        : level === 2
          ? 'font-semibold text-sm mt-1.5 mb-0.5'
          : 'font-semibold text-xs mt-1 mb-0.5 text-gray-500'
      elements.push(<p key={i} className={className}>{renderInline(headingMatch[2])}</p>)
      return
    }

    const listMatch = trimmed.match(/^[-*]\s+(.+)/) || trimmed.match(/^\d+\.\s+(.+)/)
    if (listMatch) {
      listItems.push(listMatch[1])
    } else {
      flushList(`list-${i}`)
      if (trimmed === '') {
        elements.push(<div key={i} className="h-1" />)
      } else {
        elements.push(<p key={i}>{renderInline(trimmed)}</p>)
      }
    }
  })

  flushList('list-end')
  if (inCode && codeLines.length > 0) {
    elements.push(
      <pre key="code-end" className="my-1.5 rounded-lg bg-gray-50 p-3 text-xs font-mono overflow-x-auto border border-gray-200">
        <code>{codeLines.join('\n')}</code>
      </pre>
    )
  }
  if (inTable) flushTable('table-end')

  return <div className="space-y-0.5">{elements}</div>
}

// ============================================
// ChatMessage component
// ============================================

interface ChatMessageProps {
  message: ChatMessageData
  isLast?: boolean
  onRegenerate?: () => void
  isPending?: boolean
  onFeedback?: (queryId: string, score: 1 | 5) => void
}

function ChatMessageItem({ message, isLast = false, onRegenerate, isPending = false, onFeedback }: ChatMessageProps) {
  const [feedbackSubmitted, setFeedbackSubmitted] = useState(false)
  const [copied, setCopied] = useState(false)

  const isUser = message.role === 'user'

  const handleCopy = async () => {
    await navigator.clipboard.writeText(message.content)
    setCopied(true)
    setTimeout(() => setCopied(false), 2000)
  }

  const handleFeedback = (score: 1 | 5) => {
    if (!message.queryId || feedbackSubmitted) return
    onFeedback?.(message.queryId, score)
    setFeedbackSubmitted(true)
  }

  return (
    <div className={cn('flex', isUser ? 'justify-end' : 'justify-start')}>
      <div className="max-w-[85%] space-y-2">
        <div className={cn(
          'rounded-2xl px-4 py-2.5 text-sm leading-relaxed',
          isUser
            ? 'bg-primary text-primary-foreground rounded-br-sm'
            : 'bg-muted text-foreground rounded-bl-sm'
        )}>
          {isUser ? (
            <span className="whitespace-pre-wrap">{message.content}</span>
          ) : (
            <MarkdownContent text={message.content} />
          )}
        </div>

        {!isUser && message.sources && message.sources.length > 0 && (
          <div className="space-y-1.5 pl-1">
            <p className="text-xs text-muted-foreground">Sources</p>
            {message.sources.map((source) => (
              <div key={source.id} className="flex items-start gap-2 rounded-lg border border-border bg-muted/50 px-3 py-2 text-xs">
                <div className="flex-1 min-w-0">
                  <p className="font-medium text-foreground truncate">{source.title}</p>
                  {source.excerpt && <p className="text-muted-foreground mt-0.5 line-clamp-2">{source.excerpt}</p>}
                </div>
                {source.url && (
                  <a href={source.url} target="_blank" rel="noopener noreferrer"
                    className="shrink-0 text-muted-foreground hover:text-foreground transition-colors">
                    <ExternalLink className="h-3.5 w-3.5" />
                  </a>
                )}
              </div>
            ))}
          </div>
        )}

        {!isUser && (
          <div className="flex items-center gap-1 pl-1">
            <button
              onClick={handleCopy}
              className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
              aria-label="Copy"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-green-600" /> : <Copy className="h-3.5 w-3.5" />}
            </button>

            {isLast && onRegenerate && (
              <button
                onClick={onRegenerate}
                disabled={isPending}
                className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors disabled:opacity-40"
                aria-label="Regenerate"
              >
                <RefreshCw className={cn('h-3.5 w-3.5', isPending && 'animate-spin')} />
              </button>
            )}

            {message.queryId && onFeedback && (
              feedbackSubmitted ? (
                <span className="text-xs text-muted-foreground">Thanks for the feedback!</span>
              ) : (
                <>
                  <button onClick={() => handleFeedback(5)}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label="Thumbs up">
                    <ThumbsUp className="h-3.5 w-3.5" />
                  </button>
                  <button onClick={() => handleFeedback(1)}
                    className="rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground transition-colors"
                    aria-label="Thumbs down">
                    <ThumbsDown className="h-3.5 w-3.5" />
                  </button>
                </>
              )
            )}
          </div>
        )}
      </div>
    </div>
  )
}

// ============================================
// MessageList
// ============================================

export interface MessageListProps {
  messages: ChatMessageData[]
  isPending?: boolean
  isStreaming?: boolean
  suggestedQuestions?: string[]
  onSuggestedQuestion?: (q: string) => void
  onRegenerate?: () => void
  isRegenerating?: boolean
  onFeedback?: (queryId: string, score: 1 | 5) => void
  emptyState?: React.ReactNode
  messagesEndRef?: React.RefObject<HTMLDivElement | null>
}

export function MessageList({
  messages,
  isPending = false,
  isStreaming = false,
  suggestedQuestions = [],
  onSuggestedQuestion,
  onRegenerate,
  isRegenerating = false,
  onFeedback,
  emptyState,
  messagesEndRef,
}: MessageListProps) {
  const lastAssistantIndex = messages.reduce((last, m, i) => m.role === 'assistant' ? i : last, -1)

  if (messages.length === 0) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-4 text-center">
        {emptyState ?? (
          <p className="text-sm text-muted-foreground px-4">Ask me anything...</p>
        )}
      </div>
    )
  }

  return (
    <>
      {messages.map((message, index) => (
        <ChatMessageItem
          key={message.id}
          message={message}
          isLast={index === lastAssistantIndex && message.role === 'assistant'}
          onRegenerate={onRegenerate}
          isPending={isRegenerating || isPending}
          onFeedback={onFeedback}
        />
      ))}

      {suggestedQuestions.length > 0 && !isPending && (
        <div className="space-y-1.5 pl-1">
          <p className="text-xs text-muted-foreground">You might also ask</p>
          {suggestedQuestions.map((q) => (
            <button
              key={q}
              type="button"
              onClick={() => onSuggestedQuestion?.(q)}
              className="w-full rounded-lg border border-border px-3 py-1.5 text-left text-xs hover:bg-muted transition-colors"
            >
              {q}
            </button>
          ))}
        </div>
      )}

      {(isPending || (isStreaming && messages[messages.length - 1]?.content === '')) && (
        <div className="flex items-center gap-2 text-sm text-muted-foreground">
          <Loader2 className="h-4 w-4 animate-spin" />
          <span>Thinking...</span>
        </div>
      )}

      <div ref={messagesEndRef} />
    </>
  )
}
