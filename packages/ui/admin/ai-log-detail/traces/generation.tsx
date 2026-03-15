'use client'

import { useState } from 'react'
import { ChevronUp, ChevronDown } from 'lucide-react'
import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function GenerationTrace({
  trace,
  pipelineStage,
  query,
  response,
}: {
  trace: PipelineTrace
  pipelineStage: Record<string, unknown> | null
  query: string
  response: string | null
}) {
  const g = trace.generation
  const [showMemoryPreview, setShowMemoryPreview] = useState(false)
  if (!g) return <p className="text-[11px] text-wb-40">No trace data (legacy record)</p>
  const model = pipelineStage?.model as string | null | undefined
  const tokenCount = pipelineStage?.token_count as number | null | undefined
  const durationMs = pipelineStage?.duration_ms as number | null | undefined

  return (
    <div>
      <StageDesc>Injects the selected context documents along with the user query and any personalization data into the LLM prompt to generate the final response. Simultaneously outputs suggested follow-up questions.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1.5">
          <KVRow label="Trigger" value="All full pipeline queries (skipped on cache hit)" />
          <KVRow label="Context docs" value={`${g.context_doc_count} records`} />
          <KVRow label="Query" value={<span className="italic text-wb-60 line-clamp-1">{query}</span>} />
          {g.context_doc_titles && g.context_doc_titles.length > 0 && (
            <div>
              <p className="text-wb-40 text-[10px] mb-1">Documents injected into prompt (first {g.context_doc_titles.length}):</p>
              <ol className="space-y-0.5">
                {g.context_doc_titles.map((title, i) => (
                  <li key={i} className="flex gap-1.5 text-[11px]">
                    <span className="shrink-0 text-wb-40 tabular-nums">{i + 1}.</span>
                    <span className="text-wb-70 truncate">{title}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          <div className="flex items-center gap-2">
            <span className="text-wb-40">Prompt template:</span>
            <TraceBadge
              text={g.prompt_template === 'personalized' ? 'Personalized' : g.prompt_template === 'default' ? 'Default' : g.personalized ? 'Personalized' : 'Default'}
              color={g.prompt_template === 'personalized' || g.personalized ? 'violet' : 'default'}
            />
          </div>
          {g.ability_level != null && (
            <KVRow label="Ability level" value={
              <TraceBadge
                text={g.ability_level >= 120 ? 'Advanced (5.12+)' : g.ability_level >= 100 ? 'Intermediate (5.10-5.11)' : 'Beginner'}
                color={g.ability_level >= 120 ? 'violet' : g.ability_level >= 100 ? 'blue' : 'default'}
              />
            } />
          )}
          {g.memory_summary_preview !== undefined && g.memory_summary_preview !== null && (
            <div>
              <button
                onClick={() => setShowMemoryPreview((v) => !v)}
                className="flex items-center gap-1 text-[11px] text-wb-50 hover:text-wb-70"
              >
                {showMemoryPreview ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                Memory summary preview
              </button>
              {showMemoryPreview && (
                <pre className="mt-1 font-sans text-wb-60 bg-wb-5 rounded px-2 py-1.5 text-[10px] whitespace-pre-wrap leading-relaxed max-h-24 overflow-auto">
                  {g.memory_summary_preview}
                </pre>
              )}
            </div>
          )}
          {g.memory_summary_length != null && g.memory_summary_length > 0 && !g.memory_summary_preview && (
            <KVRow label="Memory length" value={`${g.memory_summary_length} chars`} />
          )}
        </div>
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-1">
          {model && <KVRow label="Model" value={model.split('/').pop() ?? model} />}
          <KVRow label="Personalized" value={g.personalized ? 'Yes (history injected)' : 'No (generic response)'} />
          {durationMs != null && <KVRow label="Generation time" value={`${durationMs} ms`} />}
        </div>
      </StageSection>
      <StageSection type="output">
        <div className="space-y-1">
          {tokenCount != null && <KVRow label="Token usage" value={`${tokenCount} tokens`} />}
          {g.suggested_questions && g.suggested_questions.length > 0 && (
            <div>
              <p className="text-wb-40 mb-1">Suggested follow-up questions ({g.suggested_questions.length}):</p>
              <ol className="space-y-0.5">
                {g.suggested_questions.map((q, i) => (
                  <li key={i} className="flex gap-2">
                    <span className="shrink-0 text-wb-40 tabular-nums">{i + 1}.</span>
                    <span className="text-wb-70">{q}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
          {response && (
            <div>
              <p className="text-wb-40 mb-1">Response preview:</p>
              <p className="text-wb-70 line-clamp-3 italic">{response}</p>
            </div>
          )}
        </div>
      </StageSection>
    </IOFlow>
    </div>
  )
}
