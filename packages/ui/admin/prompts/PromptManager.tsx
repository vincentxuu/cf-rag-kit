'use client'

import React, { useState, useEffect, useRef, useCallback } from 'react'
import {
  Loader2,
  FileText,
  ChevronDown,
  Save,
  CheckCircle,
  History,
  RotateCcw,
  AlertTriangle,
  Eye,
  Edit,
} from 'lucide-react'
import { formatDate } from '../../lib/utils'
import type { AIPrompt, AIPromptDefault } from '@cf-rag-kit/api-client'

// ============================================
// Default prompt names and variable map
// ============================================

export interface PromptVariableInfo {
  label: string
  variables: string[]
}

export const DEFAULT_PROMPT_VARIABLE_MAP: Record<string, PromptVariableInfo> = {
  system_prompt: { label: 'System Prompt', variables: [] },
  tool_selection_prompt: { label: 'Tool Selection (Query Parsing)', variables: ['query', 'crags', 'areas', 'regions'] },
  general_knowledge_system_prompt: { label: 'General Knowledge System Prompt', variables: [] },
  hyde_prompt: { label: 'HyDE Document Generation', variables: ['query'] },
  judge_prompt: { label: 'Judge Quality Evaluation', variables: ['context', 'query', 'response'] },
  self_reflection_prompt: { label: 'Self-Reflection', variables: ['query', 'answer'] },
  contextual_chunk_prompt: { label: 'Contextual RAG Semantic Summary', variables: ['type', 'content'] },
  multi_query_expansion_prompt: { label: 'Multi-Query Expansion', variables: ['query', 'count'] },
  agentic_decision_prompt: { label: 'Agentic Decision', variables: ['query', 'count', 'evidence_summary', 'min_docs', 'remaining_steps'] },
  query_template: { label: 'Query Template', variables: ['context', 'query'] },
}

export const DEFAULT_PROMPT_NAMES = Object.keys(DEFAULT_PROMPT_VARIABLE_MAP)

// ============================================
// PromptEditor
// ============================================

interface PromptEditorProps {
  name: string
  defaultPrompt: { content: string; variables: string[] } | null
  variables: string[]
  versions: AIPrompt[] | null
  isSaving: boolean
  onSave: (content: string) => Promise<void>
}

function PromptEditor({ name, defaultPrompt, variables, versions, isSaving, onSave }: PromptEditorProps) {
  const activeVersion = versions?.find((v) => v.status === 'active')
  const isUsingDefault = !activeVersion

  const [tab, setTab] = useState<'editor' | 'history'>('editor')
  const [content, setContent] = useState('')
  const [saved, setSaved] = useState(false)
  const [warning, setWarning] = useState<string | null>(null)
  const [previewVersion, setPreviewVersion] = useState<AIPrompt | null>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    if (activeVersion) {
      setContent(activeVersion.content ?? '')
    } else if (defaultPrompt) {
      setContent(defaultPrompt.content)
    }
  }, [activeVersion, defaultPrompt])

  const validateVariables = useCallback(
    (text: string): string | null => {
      if (variables.length === 0) return null
      const missing = variables.filter((v) => !text.includes(`{${v}}`))
      if (missing.length === 0) return null
      return `Missing variables: ${missing.map((v) => `{${v}}`).join(', ')} — saving may break functionality.`
    },
    [variables]
  )

  const insertVariable = (variable: string) => {
    const textarea = textareaRef.current
    if (!textarea) return
    const start = textarea.selectionStart
    const end = textarea.selectionEnd
    const placeholder = `{${variable}}`
    const newContent = content.slice(0, start) + placeholder + content.slice(end)
    setContent(newContent)
    requestAnimationFrame(() => {
      textarea.focus()
      textarea.selectionStart = textarea.selectionEnd = start + placeholder.length
    })
  }

  const doSave = async (saveContent: string) => {
    try {
      await onSave(saveContent)
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch {
      alert('Save failed — please try again.')
    }
  }

  const handleSave = async () => {
    if (!content.trim()) return
    const warn = validateVariables(content)
    if (warn) { setWarning(warn); return }
    await doSave(content)
  }

  const handleSaveWithWarning = async () => {
    setWarning(null)
    await doSave(content)
  }

  const handleRollback = async (version: AIPrompt) => {
    if (!confirm(`Rollback to v${version.version}? A new active version will be created from this content.`)) return
    await doSave(version.content ?? '')
    setPreviewVersion(null)
    setTab('editor')
  }

  const handleResetToDefault = async () => {
    if (!defaultPrompt) return
    if (!confirm('Reset to default template? A new version will be created from the default content.')) return
    await doSave(defaultPrompt.content)
  }

  return (
    <div className="border-t border-gray-100 px-5 pb-5">
      <div className="flex items-center justify-between py-3">
        <div className="flex gap-1 rounded-lg bg-gray-50 p-0.5">
          <button
            onClick={() => setTab('editor')}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              tab === 'editor' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            <Edit className="h-3 w-3" />
            Edit
          </button>
          <button
            onClick={() => setTab('history')}
            className={`flex items-center gap-1 rounded-md px-2.5 py-1 text-xs font-medium transition-colors ${
              tab === 'history' ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-400 hover:text-gray-600'
            }`}
          >
            <History className="h-3 w-3" />
            History
            {versions && versions.length > 0 && (
              <span className="rounded-full bg-gray-100 px-1.5 text-[10px] text-gray-500">
                {versions.length}
              </span>
            )}
          </button>
        </div>

        {defaultPrompt && !isUsingDefault && (
          <button
            onClick={handleResetToDefault}
            disabled={isSaving}
            className="flex items-center gap-1 rounded-lg border border-gray-200 px-2.5 py-1 text-xs text-gray-500 hover:bg-gray-50 transition-colors"
          >
            <RotateCcw className="h-3 w-3" />
            Reset to Default
          </button>
        )}
      </div>

      {tab === 'editor' && (
        <div className="space-y-3">
          {isUsingDefault && (
            <div className="flex items-center gap-2 rounded-lg bg-amber-50 border border-amber-200 px-3 py-2 text-xs text-amber-700">
              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
              Using default template. Save after editing to create your first custom version.
            </div>
          )}

          {variables.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[10px] font-medium text-gray-400">Variables:</span>
              {variables.map((v) => (
                <button
                  key={v}
                  onClick={() => insertVariable(v)}
                  className="rounded bg-gray-50 border border-gray-200 px-1.5 py-0.5 font-mono text-[11px] text-gray-600 hover:bg-gray-100 transition-colors"
                >
                  {`{${v}}`}
                </button>
              ))}
            </div>
          )}

          <textarea
            ref={textareaRef}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            rows={14}
            className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2.5 font-mono text-xs leading-relaxed outline-none focus:ring-2 focus:ring-gray-900 resize-y"
            placeholder="Enter prompt content..."
            spellCheck={false}
          />

          {warning && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3 space-y-2">
              <div className="flex items-start gap-2 text-xs text-amber-700">
                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                <span>{warning}</span>
              </div>
              <div className="flex gap-2">
                <button
                  onClick={handleSaveWithWarning}
                  disabled={isSaving}
                  className="rounded-md bg-amber-600 px-2.5 py-1 text-xs text-white hover:bg-amber-700 transition-colors"
                >
                  Save Anyway
                </button>
                <button
                  onClick={() => setWarning(null)}
                  className="rounded-md border border-gray-200 px-2.5 py-1 text-xs text-gray-600 hover:bg-gray-50 transition-colors"
                >
                  Cancel
                </button>
              </div>
            </div>
          )}

          <div className="flex items-center justify-end">
            <button
              onClick={handleSave}
              disabled={isSaving || !content.trim()}
              className="flex items-center gap-1.5 rounded-lg bg-gray-900 px-4 py-2 text-xs text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
            >
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : saved ? (
                <CheckCircle className="h-3.5 w-3.5" />
              ) : (
                <Save className="h-3.5 w-3.5" />
              )}
              {saved ? 'Saved!' : isUsingDefault ? 'Create Custom Version' : 'Save New Version'}
            </button>
          </div>
        </div>
      )}

      {tab === 'history' && (
        <div className="space-y-2">
          {!versions?.length ? (
            <p className="py-6 text-center text-xs text-gray-400">
              No version history — all queries use the default template
            </p>
          ) : (
            versions.map((v) => (
              <div
                key={v.id}
                className={`rounded-lg border transition-all ${previewVersion?.id === v.id ? 'border-gray-400' : 'border-gray-200'}`}
              >
                <div className="flex items-center justify-between px-3 py-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono text-xs font-medium text-gray-900">v{v.version}</span>
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                      v.status === 'active' ? 'bg-emerald-50 text-emerald-700' : 'bg-gray-100 text-gray-400'
                    }`}>
                      {v.status === 'active' ? 'Active' : 'Archived'}
                    </span>
                    <span className="text-[10px] text-gray-400">{formatDate(v.updated_at)}</span>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      onClick={() => setPreviewVersion(previewVersion?.id === v.id ? null : v)}
                      className="flex items-center gap-1 rounded border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500 hover:bg-gray-50 transition-colors"
                    >
                      <Eye className="h-2.5 w-2.5" />
                      {previewVersion?.id === v.id ? 'Collapse' : 'Preview'}
                    </button>
                    {v.status !== 'active' && (
                      <button
                        onClick={() => handleRollback(v)}
                        disabled={isSaving}
                        className="flex items-center gap-1 rounded border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500 hover:bg-emerald-50 hover:text-emerald-700 transition-colors"
                      >
                        <RotateCcw className="h-2.5 w-2.5" />
                        Rollback
                      </button>
                    )}
                  </div>
                </div>
                {previewVersion?.id === v.id && v.content && (
                  <div className="border-t border-gray-100 px-3 py-2">
                    <pre className="max-h-48 overflow-auto whitespace-pre-wrap rounded bg-gray-50 p-2.5 font-mono text-[11px] text-gray-700">
                      {v.content}
                    </pre>
                  </div>
                )}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  )
}

// ============================================
// PromptManager — main component
// ============================================

export interface PromptManagerProps {
  /** All prompts fetched from API */
  prompts: AIPrompt[] | null
  /** Default prompt definitions */
  defaults: AIPromptDefault[] | null
  isLoading: boolean
  /** Versions for a specific prompt name */
  getVersionsByName: (name: string) => AIPrompt[] | null
  /** Custom variable map (defaults to DEFAULT_PROMPT_VARIABLE_MAP) */
  promptVariableMap?: Record<string, PromptVariableInfo>
  /** Custom prompt name list (defaults to DEFAULT_PROMPT_NAMES) */
  promptNames?: string[]
  /** Called when user saves a prompt version */
  onCreatePrompt: (data: { name: string; content: string; variables: string[]; status: 'active' }) => Promise<void>
}

export function PromptManager({
  prompts,
  defaults,
  isLoading,
  getVersionsByName,
  promptVariableMap = DEFAULT_PROMPT_VARIABLE_MAP,
  promptNames = DEFAULT_PROMPT_NAMES,
  onCreatePrompt,
}: PromptManagerProps) {
  const [expanded, setExpanded] = useState<string | null>(null)
  const [savingName, setSavingName] = useState<string | null>(null)

  // Build active version map
  const activeMap = new Map<string, { version: number; updated_at: string }>()
  if (prompts) {
    for (const p of prompts) {
      if (p.status === 'active' && !activeMap.has(p.name)) {
        activeMap.set(p.name, { version: p.version, updated_at: p.updated_at })
      }
    }
  }

  const handleSave = async (name: string, content: string, variables: string[]) => {
    setSavingName(name)
    try {
      await onCreatePrompt({ name, content, variables, status: 'active' })
    } finally {
      setSavingName(null)
    }
  }

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-xl font-bold text-gray-900">Prompt Management</h1>
        <p className="mt-1 text-sm text-gray-500">
          Manage the AI system's core prompt templates — click to expand and edit
        </p>
      </div>

      {isLoading ? (
        <div className="flex justify-center py-12">
          <Loader2 className="h-5 w-5 animate-spin text-gray-400" />
        </div>
      ) : (
        <div className="space-y-2">
          {promptNames.map((name) => {
            const info = promptVariableMap[name]
            const active = activeMap.get(name)
            const def = defaults?.find((d) => d.name === name)
            const isOpen = expanded === name
            const versions = getVersionsByName(name)

            return (
              <div
                key={name}
                className={`rounded-xl border bg-white transition-all ${
                  isOpen ? 'border-gray-400 shadow-sm' : 'border-gray-200'
                }`}
              >
                <button
                  onClick={() => setExpanded(isOpen ? null : name)}
                  className="flex w-full items-center justify-between px-5 py-4 text-left"
                >
                  <div className="flex items-center gap-4 min-w-0">
                    <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg transition-colors ${
                      isOpen ? 'bg-gray-100 text-gray-700' : 'bg-gray-50 text-gray-400'
                    }`}>
                      <FileText className="h-4 w-4" />
                    </div>
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium text-gray-900">
                          {info?.label ?? def?.label ?? name}
                        </span>
                        {active ? (
                          <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-xs font-medium text-emerald-700">
                            v{active.version}
                          </span>
                        ) : (
                          <span className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-400">
                            Using default
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 flex items-center gap-2 text-xs text-gray-400">
                        <code className="rounded bg-gray-50 px-1.5 py-0.5 font-mono text-gray-500">{name}</code>
                        {active && <span>{formatDate(active.updated_at)}</span>}
                      </div>
                    </div>
                  </div>
                  <ChevronDown className={`h-4 w-4 shrink-0 text-gray-300 transition-transform duration-200 ${isOpen ? 'rotate-180' : ''}`} />
                </button>

                {isOpen && (
                  <PromptEditor
                    name={name}
                    defaultPrompt={def ?? null}
                    variables={info?.variables ?? def?.variables ?? []}
                    versions={versions}
                    isSaving={savingName === name}
                    onSave={(content) => handleSave(name, content, info?.variables ?? def?.variables ?? [])}
                  />
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}
