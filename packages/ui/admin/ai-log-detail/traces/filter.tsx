'use client'

import { StageDesc, StageSection, IOFlow, TraceBadge, KVRow } from '../shared'
import type { PipelineTrace } from '../types'

export function FilterTrace({ trace }: { trace: PipelineTrace | null; pipelineStage: Record<string, unknown> | null }) {
  const f = trace?.filter
  const qp = trace?.query_parsing

  if (!f) return (
    <div>
      <StageDesc>Converts structured params extracted by query_parsing into metadata filters for the vector database, narrowing the candidate search space. Supports sources: llm_parsed, regex_fallback, sim_route, and history_supplemented.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <p className="text-wb-40">Structured params from query_parsing</p>
      </StageSection>
      <StageSection type="decision">
        <p className="text-wb-40">No trace data (legacy or cache hit)</p>
      </StageSection>
      <StageSection type="output">
        <p className="text-wb-40">No filter applied (general-knowledge or no structured params)</p>
      </StageSection>
    </IOFlow>
    </div>
  )

  const sourceColors: Record<string, 'emerald' | 'blue' | 'amber' | 'violet'> = {
    llm_parsed: 'emerald',
    regex_fallback: 'amber',
    sim_route: 'blue',
    history_supplemented: 'violet',
  }
  const params = qp?.params ?? {}
  const matchedTexts = f.matched_texts ?? {}
  const resolvedIds = f.resolved_ids ?? {}

  return (
    <div>
      <StageDesc>Converts structured params extracted by query_parsing into metadata filters for the vector database, narrowing the candidate search space. Supports sources: llm_parsed, regex_fallback, sim_route, and history_supplemented.</StageDesc>
    <IOFlow>
      <StageSection type="input">
        <div className="space-y-1">
          <KVRow label="Trigger" value="search tool selected and query_parsing extracted structured params; general-knowledge skips" />
          <p className="text-wb-40 text-[10px] mt-0.5">LLM extracted params (from query_parsing):</p>
          {Object.keys(params).length > 0 ? (
            Object.entries(params).map(([k, v]) => (
              <KVRow key={k} label={k} value={JSON.stringify(v)} />
            ))
          ) : (
            <p className="text-wb-40">No structured params</p>
          )}
        </div>
      </StageSection>
      <StageSection type="decision">
        <div className="space-y-2">
          <div className="flex items-center gap-2">
            <span className="text-wb-40">Filter source:</span>
            <TraceBadge text={f.source} color={sourceColors[f.source] ?? 'default'} />
            {f.source === 'regex_fallback' && <span className="text-wb-50">LLM parsing failed — fell back to regex</span>}
          </div>
          {f.history_supplemented && (
            <div className="flex items-center gap-2">
              <TraceBadge text="Supplemented from history" color="violet" />
              <span className="text-wb-50">Location resolved from recent conversation</span>
            </div>
          )}
          {Object.keys(matchedTexts).length > 0 && (
            <div>
              <p className="text-wb-40 mb-1">Raw text that triggered each field:</p>
              <div className="space-y-0.5">
                {Object.entries(matchedTexts).map(([field, text]) => (
                  <div key={field} className="flex items-start gap-2">
                    <TraceBadge text={field} color="blue" />
                    <span className="text-wb-70 italic">&ldquo;{text}&rdquo;</span>
                  </div>
                ))}
              </div>
            </div>
          )}
          {Object.keys(resolvedIds).length > 0 && (
            <div>
              <p className="text-wb-40 mb-1">DB-resolved IDs:</p>
              <div className="space-y-0.5">
                {Object.entries(resolvedIds).map(([key, val]) => (
                  <KVRow key={key} label={key} value={Array.isArray(val) ? (val as string[]).join(', ') : String(val ?? '—')} />
                ))}
              </div>
            </div>
          )}
        </div>
      </StageSection>
      <StageSection type="output">
        <div className="space-y-1">
          <p className="text-wb-40 text-[10px]">Final metadata filter:</p>
          <pre className="font-mono text-wb-70 bg-wb-5 rounded px-2 py-1.5 overflow-auto max-h-32 text-[10px]">
            {JSON.stringify(f.applied, null, 2)}
          </pre>
        </div>
      </StageSection>
    </IOFlow>
    </div>
  )
}
