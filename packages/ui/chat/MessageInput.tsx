'use client'

import React, { useRef } from 'react'
import { Send, Square } from 'lucide-react'
import { cn } from '../lib/utils'

export interface MessageInputProps {
  value: string
  onChange: (value: string) => void
  onSubmit: (value: string) => void
  onStop?: () => void
  isStreaming?: boolean
  isPending?: boolean
  placeholder?: string
  disabled?: boolean
}

export function MessageInput({
  value,
  onChange,
  onSubmit,
  onStop,
  isStreaming = false,
  isPending = false,
  placeholder = 'Ask me anything... (Enter to send)',
  disabled = false,
}: MessageInputProps) {
  const inputRef = useRef<HTMLTextAreaElement>(null)

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      onSubmit(value)
    }
  }

  return (
    <div className="shrink-0 border-t border-border p-3">
      <div className={cn(
        'flex items-end gap-2 rounded-xl border border-border bg-background px-3 py-2',
        'focus-within:ring-2 focus-within:ring-ring'
      )}>
        <textarea
          ref={inputRef}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={handleKeyDown}
          placeholder={placeholder}
          rows={1}
          disabled={disabled}
          className="flex-1 resize-none bg-transparent text-sm outline-none placeholder:text-muted-foreground disabled:opacity-50"
          style={{ maxHeight: '120px' }}
          aria-label="Message input"
        />
        {isStreaming ? (
          <button
            type="button"
            onClick={onStop}
            className="rounded-lg bg-muted p-1.5 text-foreground hover:bg-muted/80 transition-colors"
            aria-label="Stop generation"
          >
            <Square className="h-3.5 w-3.5" />
          </button>
        ) : (
          <button
            type="button"
            onClick={() => onSubmit(value)}
            disabled={!value.trim() || isPending || disabled}
            className="rounded-lg bg-primary p-1.5 text-primary-foreground disabled:opacity-50 hover:bg-primary/90 transition-colors"
            aria-label="Send"
          >
            <Send className="h-3.5 w-3.5" />
          </button>
        )}
      </div>
    </div>
  )
}
